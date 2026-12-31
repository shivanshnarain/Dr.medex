import React, { useState, useEffect, useCallback } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  ShieldCheck,
  CheckCircle2,
  XCircle,
  Globe,
  RefreshCw,
  Play,
  Lock,
  AlertCircle,
  Loader2,
  ArrowRight
} from "lucide-react";
import { AdminLayout } from "../components/admin/AdminLayout";
import { useAdminAuth } from "../context/AdminAuthContext";
import { readAdminCache, fetchWithAdminCache, invalidateAdminCache, subscribeAdminCacheKey } from "../lib/adminDataCache";

interface CountryResult {
  countryName: string;
  countryCode: string;
  currency: string;
  paymentMethods: string;
  status: "PASS" | "RESTRICTED" | "FAILED" | "NOT TESTED";
  details: string;
}

interface ScenarioResult {
  name: string;
  description: string;
  status: "PASS" | "FAILED" | "PENDING";
  durationMs: number;
  details: string;
}

interface FullReport {
  generatedAt: string;
  summary: {
    overallStatus: string;
    liveApiStatus?: string;
    liveRealPaymentStatus?: string;
  };
  liveDiagnostic?: {
    mode?: string;
    timestamp?: string;
    oauthStatus?: string;
    oauthLatencyMs?: number;
    webhookRegistration?: string;
    webhookId?: string;
    webhookHttpsEndpoint?: string;
    subscribedEventsCount?: number;
  };
  multiCountry?: {
    passedCount: number;
    restrictedCount: number;
    failedCount: number;
    results: CountryResult[];
  };
  lifecycle?: {
    totalScenarios: number;
    passed: number;
    failed: number;
    scenarios: ScenarioResult[];
  };
}

export const AdminPayPalHealthPage: React.FC = () => {
  const { adminFetch } = useAdminAuth();

  const cachedPayPal = readAdminCache<any>("paypal_health_overview");
  const [report, setReport] = useState<FullReport | null>(() => cachedPayPal?.report || null);
  const [paypalIncidents, setPaypalIncidents] = useState<any[]>(() => cachedPayPal?.incidents || []);
  const [liveProbe, setLiveProbe] = useState<any>(() => cachedPayPal?.provider || null);

  const [isLoading, setIsLoading] = useState(!cachedPayPal);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [diagTab, setDiagTab] = useState<"countries" | "lifecycle">("countries");
  const [notice, setNotice] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const loadAll = useCallback(
    async (forceRefresh = false) => {
      if (!cachedPayPal) setIsLoading(true);
      try {
        const data = await fetchWithAdminCache(
          "paypal_health_overview",
          async () => {
            const [sumRes, intRes, incRes] = await Promise.all([
              adminFetch("/api/admin/paypal-health/summary").catch(() => null),
              adminFetch("/api/admin/integrations/overview").catch(() => null),
              adminFetch("/api/admin/integrations/incidents?provider=paypal").catch(() => null)
            ]);
            const sumJson = sumRes && sumRes.ok ? await sumRes.json().catch(() => null) : null;
            const intJson = intRes && intRes.ok ? await intRes.json().catch(() => null) : null;
            const incJson = incRes && incRes.ok ? await incRes.json().catch(() => null) : null;
            const paypalRow = Array.isArray(intJson?.integrations)
              ? intJson.integrations.find((i: any) => i.id === "paypal") || null
              : null;
            return {
              report: sumJson?.success ? sumJson.report : null,
              provider: paypalRow,
              incidents: Array.isArray(incJson?.incidents) ? incJson.incidents : []
            };
          },
          { forceRefresh }
        );
        if (data?.report) setReport(data.report);
        setLiveProbe(data?.provider || null);
        setPaypalIncidents(data?.incidents || []);
      } catch (err: any) {
        setNotice({ type: "error", text: err?.message || "Failed to load PayPal Health diagnostics." });
      } finally {
        setIsLoading(false);
      }
    },
    [adminFetch, cachedPayPal]
  );

  useEffect(() => {
    loadAll(false);
    return subscribeAdminCacheKey("paypal_health_overview", () => {
      const fresh = readAdminCache<any>("paypal_health_overview");
      if (fresh) {
        if (fresh.report) setReport(fresh.report);
        setLiveProbe(fresh.provider || null);
        setPaypalIncidents(fresh.incidents || []);
        setIsLoading(false);
      }
    });
  }, [loadAll]);

  const handleTestConnection = async () => {
    setActionBusy("connect");
    setNotice(null);
    try {
      const res = await adminFetch("/api/admin/integrations/paypal/test", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.message || "PayPal connection test failed.");
      }
      setLiveProbe(data.result);
      invalidateAdminCache("paypal_health_overview");
      invalidateAdminCache("integrations_overview");
      setNotice({
        type: data.result?.statusCode === "RED" ? "error" : "success",
        text: `Connection check: ${data.result?.statusLabel} (${data.result?.latencyMs ?? 0} ms) — ${data.result?.message}`
      });
      await loadAll(true);
    } catch (err: any) {
      setNotice({ type: "error", text: err?.message || "Connection test failed." });
    } finally {
      setActionBusy(null);
    }
  };

  const handleRunSuite = async (endpoint: "run-live-diagnostic" | "run-sandbox", label: string) => {
    setActionBusy(endpoint);
    setNotice(null);
    try {
      const res = await adminFetch(`/api/admin/paypal-health/${endpoint}`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.message || `${label} failed.`);
      }
      invalidateAdminCache("paypal_health_overview");
      await loadAll(true);
      setNotice({ type: "success", text: `${label} completed cleanly without real customer charges.` });
    } catch (err: any) {
      setNotice({ type: "error", text: err?.message || `${label} failed.` });
    } finally {
      setActionBusy(null);
    }
  };

  const envMode = liveProbe?.environment || report?.liveDiagnostic?.mode || "Unknown";
  const connectionStatus = liveProbe?.statusLabel || report?.summary?.overallStatus || (isLoading ? "Checking..." : "Unavailable");
  const isHealthy = liveProbe?.statusCode === "GREEN" || (!liveProbe && report?.summary?.overallStatus === "HEALTHY");

  return (
    <AdminLayout
      title="PayPal Health"
      titleClassName="text-[#2D5A4A]"
      subtitle="PayPal API availability, Sandbox/Production environment status, recent errors, and non-destructive connection testing."
      mainClassName="bg-white"
      breadcrumbs={[{ label: "PayPal Health" }]}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => loadAll(true)}
            disabled={isLoading || actionBusy !== null}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-neutral-300 hover:border-[#2D5A4A] bg-white text-black text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={13} className={isLoading ? "animate-spin" : ""} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={handleTestConnection}
            disabled={actionBusy !== null}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2D5A4A] hover:bg-[#23473A] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            {actionBusy === "connect" ? <Loader2 size={14} className="animate-spin" /> : <Activity size={14} />}
            <span>{actionBusy === "connect" ? "Testing..." : "Test Connection"}</span>
          </button>
        </div>
      }
    >
      <div className="space-y-6 bg-white text-black text-xs">
        {notice && (
          <div
            className={`p-3.5 rounded-xl border font-semibold flex items-center justify-between ${
              notice.type === "success" ? "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]" : "bg-red-50 text-red-800 border-red-300"
            }`}
          >
            <span>{notice.text}</span>
            <button type="button" onClick={() => setNotice(null)} className="cursor-pointer font-bold">
              ✕
            </button>
          </div>
        )}

        {/* 1. Overview */}
        <section className="border border-neutral-200 rounded-xl p-5 bg-white space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 pb-3">
            <h2 className="text-sm font-extrabold text-black">1. Overview</h2>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                isHealthy ? "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]" : "bg-amber-50 text-amber-800 border-amber-300"
              }`}
            >
              {connectionStatus}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="border border-neutral-200 rounded-lg p-3">
              <span className="text-neutral-500 block">Environment</span>
              <strong className="text-sm text-black">{envMode}</strong>
            </div>
            <div className="border border-neutral-200 rounded-lg p-3">
              <span className="text-neutral-500 block">API Connectivity</span>
              <strong className="text-sm text-black">
                {liveProbe?.statusLabel || report?.liveDiagnostic?.oauthStatus || "Pending check"}
              </strong>
            </div>
            <div className="border border-neutral-200 rounded-lg p-3">
              <span className="text-neutral-500 block">Financial Safety Guard</span>
              <strong className="text-[#2D5A4A]">Read-only OAuth &amp; Sandbox checks (No real card charges)</strong>
            </div>
          </div>
        </section>

        {/* 2. Connection Health */}
        <section className="border border-neutral-200 rounded-xl p-5 bg-white space-y-3">
          <h2 className="text-sm font-extrabold text-black">2. Connection Health</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="border border-neutral-200 rounded-lg p-3">
              <span className="text-neutral-500 block">Last Successful Check</span>
              <strong className="text-[#2D5A4A]">
                {liveProbe?.lastSuccessAt
                  ? new Date(liveProbe.lastSuccessAt).toLocaleString()
                  : report?.generatedAt
                  ? new Date(report.generatedAt).toLocaleString()
                  : "Not yet recorded"}
              </strong>
            </div>
            <div className="border border-neutral-200 rounded-lg p-3">
              <span className="text-neutral-500 block">Latency</span>
              <strong className="font-mono text-black">
                {liveProbe?.latencyMs != null
                  ? `${liveProbe.latencyMs} ms`
                  : report?.liveDiagnostic?.oauthLatencyMs != null
                  ? `${report.liveDiagnostic.oauthLatencyMs} ms`
                  : "N/A"}
              </strong>
            </div>
            <div className="border border-neutral-200 rounded-lg p-3">
              <span className="text-neutral-500 block">Webhook Signature Guard</span>
              <strong className="text-black">
                {liveProbe?.webhookConfigured ? "Webhook ID Configured" : report?.liveDiagnostic?.webhookRegistration || "Not verified"}
              </strong>
            </div>
            <div className="border border-neutral-200 rounded-lg p-3">
              <span className="text-neutral-500 block">Latest Result</span>
              <strong className="text-black line-clamp-2">{liveProbe?.message || "Click Test Connection to run live probe."}</strong>
            </div>
          </div>
        </section>

        {/* 3. Recent Errors & Incidents */}
        <section className="border border-neutral-200 rounded-xl p-5 bg-white space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-extrabold text-black flex items-center gap-2">
              <AlertCircle size={15} className="text-[#2D5A4A]" />
              <span>3. Recent Errors ({paypalIncidents.length})</span>
            </h2>
            <Link to="/admin/integrations/paypal" className="font-bold text-[#2D5A4A] hover:underline inline-flex items-center gap-1">
              <span>Inspect in Integration Center</span>
              <ArrowRight size={12} />
            </Link>
          </div>
          {paypalIncidents.length === 0 ? (
            <div className="p-4 rounded-lg bg-neutral-50 border border-neutral-200 text-neutral-600">
              No PayPal API or webhook error incidents currently recorded.
            </div>
          ) : (
            <div className="bg-neutral-950 border border-neutral-800 rounded-xl p-4 font-mono text-xs space-y-2">
              {paypalIncidents.slice(0, 8).map((inc) => (
                <div key={inc.incidentId} className="border-b border-neutral-800 pb-2 last:border-b-0 last:pb-0">
                  <div className="text-red-400 font-bold">
                    [{inc.errorCode}] {inc.errorTitle} ({inc.status})
                  </div>
                  <div className="text-red-300">{inc.message}</div>
                  <div className="text-neutral-400 text-[11px]">
                    {new Date(inc.latestOccurrenceAt).toLocaleString()} · {inc.affectedFeature || inc.affectedOperation}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 5. Test Connection Controls */}
        <section className="border border-neutral-200 rounded-xl p-5 bg-white space-y-3">
          <h2 className="text-sm font-extrabold text-black">4. Test Connection &amp; Non-Destructive Suites</h2>
          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={handleTestConnection}
              disabled={actionBusy !== null}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2D5A4A] hover:bg-[#23473A] text-white font-bold cursor-pointer disabled:opacity-50"
            >
              <Play size={13} />
              <span>{actionBusy === "connect" ? "Testing..." : "Test OAuth & Webhook Config"}</span>
            </button>
            <button
              type="button"
              onClick={() => handleRunSuite("run-live-diagnostic", "LIVE Diagnostic")}
              disabled={actionBusy !== null}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-neutral-300 hover:border-[#2D5A4A] font-bold cursor-pointer disabled:opacity-50"
            >
              <ShieldCheck size={13} className="text-[#2D5A4A]" />
              <span>{actionBusy === "run-live-diagnostic" ? "Running..." : "Run LIVE Safe Diagnostic"}</span>
            </button>
            <button
              type="button"
              onClick={() => handleRunSuite("run-sandbox", "Sandbox Country & Lifecycle Suite")}
              disabled={actionBusy !== null}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-neutral-300 hover:border-[#2D5A4A] font-bold cursor-pointer disabled:opacity-50"
            >
              <Globe size={13} className="text-[#2D5A4A]" />
              <span>{actionBusy === "run-sandbox" ? "Running..." : "Run Sandbox Country Suite"}</span>
            </button>
          </div>
        </section>

        {/* 5. Diagnostics Breakdown */}
        <section className="border border-neutral-200 rounded-xl overflow-hidden bg-white">
          <div className="px-5 py-3.5 border-b border-neutral-200 bg-neutral-50 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-extrabold text-black">5. Diagnostics Breakdown</h2>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setDiagTab("countries")}
                className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                  diagTab === "countries" ? "bg-[#2D5A4A] text-white" : "bg-white border border-neutral-300 text-black"
                }`}
              >
                Country Routing Matrix ({report?.multiCountry?.results?.length || 0})
              </button>
              <button
                type="button"
                onClick={() => setDiagTab("lifecycle")}
                className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                  diagTab === "lifecycle" ? "bg-[#2D5A4A] text-white" : "bg-white border border-neutral-300 text-black"
                }`}
              >
                Lifecycle Checks ({report?.lifecycle?.scenarios?.length || 0})
              </button>
            </div>
          </div>

          {diagTab === "countries" ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-neutral-50 border-b border-neutral-200 text-neutral-600 uppercase text-[10px] font-bold">
                  <tr>
                    <th className="py-2.5 px-4">Country</th>
                    <th className="py-2.5 px-4">Code</th>
                    <th className="py-2.5 px-4">Currency</th>
                    <th className="py-2.5 px-4">Routing</th>
                    <th className="py-2.5 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {(report?.multiCountry?.results || []).map((r, i) => (
                    <tr key={i} className="hover:bg-neutral-50">
                      <td className="py-2.5 px-4 font-bold text-black">{r.countryName}</td>
                      <td className="py-2.5 px-4 font-mono">{r.countryCode}</td>
                      <td className="py-2.5 px-4 font-mono">{r.currency}</td>
                      <td className="py-2.5 px-4 text-neutral-700">
                        {r.countryCode === "IN" ? "Domestic (Razorpay INR)" : "International (PayPal)"}
                      </td>
                      <td className="py-2.5 px-4">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            r.status === "PASS"
                              ? "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]"
                              : r.status === "RESTRICTED"
                              ? "bg-neutral-100 text-neutral-800 border-neutral-300"
                              : "bg-red-50 text-red-700 border-red-300"
                          }`}
                        >
                          {r.status === "PASS" && <CheckCircle2 size={11} />}
                          {r.status === "RESTRICTED" && <Lock size={11} />}
                          {r.status === "FAILED" && <XCircle size={11} />}
                          <span>{r.status}</span>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="divide-y divide-neutral-200">
              {(report?.lifecycle?.scenarios || []).map((sc, i) => (
                <div key={i} className="p-3.5 flex items-start justify-between gap-3">
                  <div>
                    <div className="font-bold text-black">
                      {i + 1}. {sc.name}
                    </div>
                    <div className="text-neutral-600 mt-0.5">{sc.details || sc.description}</div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                      sc.status === "PASS" ? "bg-[#F3F8EE] text-[#2D5A4A]" : "bg-red-50 text-red-700"
                    }`}
                  >
                    {sc.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </AdminLayout>
  );
};
