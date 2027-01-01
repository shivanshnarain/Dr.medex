import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Download,
  Edit3,
  Eye,
  Filter,
  Globe,
  Loader2,
  Lock,
  Power,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Upload,
  X
} from "lucide-react";

interface Props {
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  activeEnvironment: "sandbox" | "production";
  apiSwitches?: Record<string, any>;
  notify: (type: "success" | "error" | "warn", text: string) => void;
  onRefreshParent?: () => void;
}

const DDP_BADGE: Record<string, string> = {
  DDP: "bg-emerald-50 text-emerald-800 border-emerald-200",
  DAP: "bg-amber-50 text-amber-900 border-amber-300",
  UNVERIFIED: "bg-neutral-100 text-neutral-600 border-neutral-300",
  NONE: "bg-neutral-50 text-neutral-500 border-neutral-200"
};

const VERIFICATION_BADGE: Record<string, string> = {
  VERIFIED: "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]",
  FAILED: "bg-red-50 text-red-700 border-red-200",
  UNVERIFIED: "bg-amber-50 text-amber-800 border-amber-200",
  DOMESTIC: "bg-neutral-100 text-neutral-700 border-neutral-300"
};

const GROUP_BADGE: Record<string, string> = {
  ECONOMY: "bg-emerald-50 text-emerald-800 border-emerald-200",
  STANDARD: "bg-sky-50 text-sky-800 border-sky-200",
  PREMIUM: "bg-violet-50 text-violet-800 border-violet-200",
  SPECIAL: "bg-amber-50 text-amber-900 border-amber-300",
  DOMESTIC: "bg-neutral-100 text-neutral-700 border-neutral-300"
};

function fmtInr(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return "—";
  return `₹${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

function fmtDateShort(iso?: string | null): string {
  if (!iso) return "Never";
  try {
    return new Date(iso).toLocaleDateString();
  } catch {
    return String(iso);
  }
}

export const ShipGlobalGlobalRatesTab: React.FC<Props> = ({
  adminFetch,
  activeEnvironment,
  apiSwitches,
  notify,
  onRefreshParent
}) => {
  const [envFilter, setEnvFilter] = useState<"production" | "sandbox">(activeEnvironment || "production");
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [data, setData] = useState<any>(null);

  const [scenarioView, setScenarioView] = useState<"primary" | "sensitivity">("primary");
  const [showHandwritten, setShowHandwritten] = useState(true);
  const [showFormulaEditor, setShowFormulaEditor] = useState(false);

  const [search, setSearch] = useState("");
  const [groupFilter, setGroupFilter] = useState("ALL");
  const [verificationFilter, setVerificationFilter] = useState("ALL");
  const [ddpFilter, setDdpFilter] = useState("ALL");
  const [staleOnly, setStaleOnly] = useState(false);

  const [selectedCodes, setSelectedCodes] = useState<string[]>([]);
  const [overwriteLocked, setOverwriteLocked] = useState(false);

  const [formulaDraft, setFormulaDraft] = useState<any>(null);
  const [inspectRow, setInspectRow] = useState<any | null>(null);
  const [editRow, setEditRow] = useState<any | null>(null);
  const [showCsvImport, setShowCsvImport] = useState(false);
  const [csvImportText, setCsvImportText] = useState("");
  const [customPostcode, setCustomPostcode] = useState("");

  const rateCalcDisabled = apiSwitches?.rateCalculator?.enabled === false;

  const loadGlobalRates = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ environment: envFilter });
      const res = await adminFetch(`/api/admin/shipglobal/global-rates?${qs.toString()}`);
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success) {
        setData(json);
        if (json.formulaConfig) setFormulaDraft(json.formulaConfig);
      } else {
        notify("error", json.message || "Failed to load Global Shipping Rates.");
      }
    } catch (err: any) {
      notify("error", err?.message || "Unable to fetch Global Shipping Rates.");
    } finally {
      setLoading(false);
    }
  }, [adminFetch, envFilter, notify]);

  useEffect(() => {
    loadGlobalRates();
  }, [loadGlobalRates]);

  const rows = useMemo(() => {
    const all: any[] = data?.rows || [];
    const q = search.trim().toLowerCase();
    return all.filter((r) => {
      if (q && !r.countryName?.toLowerCase().includes(q) && !r.countryCode?.toLowerCase().includes(q)) return false;
      if (groupFilter !== "ALL" && r.rateGroup !== groupFilter) return false;
      if (verificationFilter !== "ALL" && r.verificationStatus !== verificationFilter) return false;
      if (ddpFilter !== "ALL" && r.ddpDapStatus !== ddpFilter) return false;
      if (staleOnly && !r.isStale) return false;
      return true;
    });
  }, [data, search, groupFilter, verificationFilter, ddpFilter, staleOnly]);

  const handleSaveFormula = async () => {
    if (!formulaDraft) return;
    setBusyKey("formula");
    try {
      const res = await adminFetch("/api/admin/shipglobal/global-rates/formula", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formulaDraft)
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to update formula settings.");
      notify("success", `Updated formula (GST ${json.formulaConfig.gstPercent}%, Dispatch Buffer ₹${json.formulaConfig.dispatchBufferINR}).`);
      await loadGlobalRates();
    } catch (err: any) {
      notify("error", err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleRefreshOne = async (countryCode: string, postcodeOverride = "") => {
    setBusyKey(`refresh:${countryCode}`);
    try {
      const res = await adminFetch("/api/admin/shipglobal/global-rates/research", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          environment: envFilter,
          countryCode,
          postcode: postcodeOverride || undefined,
          includeSensitivity: true,
          forceRefresh: true
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || `Refresh failed for ${countryCode}.`);
      notify("success", `${countryCode}: ${json.record?.verificationStatus} (${json.record?.bestValueService?.service || json.record?.errorMessage || "checked"}).`);
      await loadGlobalRates();
      if (inspectRow?.countryCode === countryCode && json.record) {
        setInspectRow((prev: any) => (prev ? { ...prev, ...json.record } : null));
      }
    } catch (err: any) {
      notify("error", err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleResearchAll = async (codesOnly?: string[]) => {
    const label = codesOnly?.length ? `${codesOnly.length} selected countries` : "all 195 destinations";
    if (!window.confirm(`Query live ShipGlobal ${envFilter.toUpperCase()} Rate Calculator for ${label}? Manually locked business rates will NOT be overwritten.`)) {
      return;
    }
    setBusyKey("research:batch");
    try {
      const res = await adminFetch("/api/admin/shipglobal/global-rates/research", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          environment: envFilter,
          countryCodes: codesOnly && codesOnly.length > 0 ? codesOnly : undefined,
          includeSensitivity: true,
          concurrency: 4,
          forceRefresh: true
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Batch research failed.");
      notify(
        "success",
        `Researched ${json.counts?.total || 0} destinations (${envFilter}): Verified ${json.counts?.verified || 0}, Failed ${json.counts?.failed || 0}, Unverified ${json.counts?.unverified || 0}.`
      );
      await loadGlobalRates();
    } catch (err: any) {
      notify("error", err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleApplyRecommended = async (codes: string[]) => {
    if (codes.length === 0) return;
    setBusyKey("apply:rec");
    try {
      const res = await adminFetch("/api/admin/shipglobal/global-rates/apply-recommended", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          environment: envFilter,
          countryCodes: codes,
          overwriteManualLocked: overwriteLocked
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to apply recommended rates.");
      notify("success", `Applied to ${json.updatedCount} destination(s). Skipped ${json.skippedCount} (locked/unverified/sanctioned).`);
      await loadGlobalRates();
      onRefreshParent?.();
    } catch (err: any) {
      notify("error", err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleDisableCountry = async (row: any) => {
    setBusyKey(`disable:${row.countryCode}`);
    try {
      const targetRate = row.businessRatePerKgINR ?? row.finalCostRoundedINR ?? 1600;
      const res = await adminFetch(`/api/admin/shipglobal/countries/${encodeURIComponent(row.countryCode)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          countryCode: row.countryCode,
          countryName: row.countryName,
          rateGroup: row.rateGroup === "DOMESTIC" ? "SPECIAL" : row.rateGroup,
          ratePerKgINR: targetRate,
          enabled: !row.businessEnabled,
          manualOverrideLocked: true,
          rateSource: "Manual",
          adminNotes: !row.businessEnabled ? "Enabled via Global Rates Table" : "Disabled via Global Rates Table"
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to toggle destination.");
      notify("success", `${row.countryName} is now ${!row.businessEnabled ? "ENABLED" : "DISABLED"} in customer checkout.`);
      await loadGlobalRates();
      onRefreshParent?.();
    } catch (err: any) {
      notify("error", err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveManualEdit = async () => {
    if (!editRow) return;
    setBusyKey("save:edit");
    try {
      const res = await adminFetch(`/api/admin/shipglobal/countries/${encodeURIComponent(editRow.countryCode)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          countryCode: editRow.countryCode,
          countryName: editRow.countryName,
          rateGroup: editRow.rateGroup === "DOMESTIC" ? "SPECIAL" : editRow.rateGroup,
          ratePerKgINR: Number(editRow.businessRatePerKgINR || 0),
          enabled: Boolean(editRow.businessEnabled),
          manualOverrideLocked: Boolean(editRow.manualOverrideLocked),
          rateSource: "Manual",
          adminNotes: editRow.adminNotes || "Manually approved rate override"
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to save country override.");
      notify("success", `Saved ${editRow.countryName} (${editRow.countryCode}) rate override.`);
      setEditRow(null);
      await loadGlobalRates();
      onRefreshParent?.();
    } catch (err: any) {
      notify("error", err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleExportCsv = async () => {
    setBusyKey("export");
    try {
      const res = await adminFetch(`/api/admin/shipglobal/global-rates/export?environment=${envFilter}`);
      if (!res.ok) throw new Error("Failed to export Global Rates CSV.");
      const text = await res.text();
      const blob = new Blob([text], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `shipglobal-global-rates-${envFilter}-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notify("success", "Exported all 195 destination rates as CSV.");
    } catch (err: any) {
      notify("error", err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleImportCsv = async () => {
    if (!csvImportText.trim()) return notify("warn", "Paste CSV content first.");
    setBusyKey("import");
    try {
      const res = await adminFetch("/api/admin/shipglobal/global-rates/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csvText: csvImportText, overwriteManualLocked: overwriteLocked })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "CSV import failed.");
      notify("success", `Imported ${json.importedCount} country rates (${json.skippedCount} skipped).`);
      setShowCsvImport(false);
      setCsvImportText("");
      await loadGlobalRates();
      onRefreshParent?.();
    } catch (err: any) {
      notify("error", err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const summary = data?.summary || {};
  const handwritten = data?.handwrittenComparison || null;

  return (
    <div className="space-y-5">
      {/* Environment & Scenario Header */}
      <div className="border border-neutral-200 rounded-xl bg-white p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-black text-black flex items-center gap-2">
              <Globe size={17} className="text-[#2D5A4A]" /> Global Shipping Rates &amp; Best Value Selector (195 Destinations)
            </h3>
            <p className="text-xs text-neutral-600 mt-0.5">
              Live ShipGlobal carrier breakdown (<span className="font-mono">Base Freight + Additional Charges + {data?.formulaConfig?.gstPercent ?? 18}% GST + ₹{data?.formulaConfig?.dispatchBufferINR ?? 100} Buffer</span>). Manually approved business rates stay protected on refresh.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-neutral-300 bg-neutral-50 p-0.5 text-xs font-bold">
              {(["production", "sandbox"] as const).map((e) => (
                <button
                  key={e}
                  type="button"
                  onClick={() => setEnvFilter(e)}
                  className={`px-3 py-1.5 rounded-md uppercase cursor-pointer transition ${
                    envFilter === e ? "bg-[#2D5A4A] text-white" : "text-neutral-700 hover:text-black"
                  }`}
                >
                  {e}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setShowFormulaEditor((v) => !v)}
              className="px-3 py-2 border border-neutral-300 rounded-lg text-xs font-bold hover:bg-neutral-50 cursor-pointer"
            >
              Formula &amp; GST Settings
            </button>
            <button
              type="button"
              onClick={() => handleResearchAll()}
              disabled={busyKey === "research:batch" || rateCalcDisabled}
              className="px-3 py-2 bg-[#2D5A4A] text-white rounded-lg text-xs font-bold hover:bg-black disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
            >
              {busyKey === "research:batch" ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
              Query All 195 ({envFilter.toUpperCase()})
            </button>
          </div>
        </div>

        {rateCalcDisabled && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-center gap-2 font-semibold">
            <ShieldAlert size={15} /> Rate Calculator API is currently DISABLED in API Management. Cached research quotes remain visible, but live refreshes are blocked server-side.
          </div>
        )}

        {/* KPI Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 text-xs">
          <div className="border border-neutral-200 rounded-lg p-2.5 bg-neutral-50">
            <div className="text-[10px] font-bold uppercase text-neutral-500">Destinations</div>
            <div className="text-base font-black text-black mt-0.5">{summary.totalDestinations ?? 195}</div>
          </div>
          <div className="border border-[#7AA05A]/40 rounded-lg p-2.5 bg-[#F3F8EE]">
            <div className="text-[10px] font-bold uppercase text-[#2D5A4A]">Verified</div>
            <div className="text-base font-black text-[#2D5A4A] mt-0.5">{summary.verifiedCount ?? 0}</div>
          </div>
          <div className="border border-emerald-200 rounded-lg p-2.5 bg-emerald-50">
            <div className="text-[10px] font-bold uppercase text-emerald-800">DDP Available</div>
            <div className="text-base font-black text-emerald-900 mt-0.5">{summary.ddpAvailableCount ?? 0}</div>
          </div>
          <div className="border border-amber-200 rounded-lg p-2.5 bg-amber-50">
            <div className="text-[10px] font-bold uppercase text-amber-800">DAP-Only</div>
            <div className="text-base font-black text-amber-900 mt-0.5">{summary.dapOnlyCount ?? 0}</div>
          </div>
          <div className="border border-red-200 rounded-lg p-2.5 bg-red-50">
            <div className="text-[10px] font-bold uppercase text-red-700">Failed Quotes</div>
            <div className="text-base font-black text-red-800 mt-0.5">{summary.failedCount ?? 0}</div>
          </div>
          <div className="border border-neutral-200 rounded-lg p-2.5 bg-white">
            <div className="text-[10px] font-bold uppercase text-neutral-500">Unverified</div>
            <div className="text-base font-black text-neutral-800 mt-0.5">{summary.unverifiedCount ?? 0}</div>
          </div>
          <div className="border border-neutral-200 rounded-lg p-2.5 bg-white">
            <div className="text-[10px] font-bold uppercase text-neutral-500">Manual Locked</div>
            <div className="text-base font-black text-black mt-0.5">{summary.manualLockedCount ?? 0}</div>
          </div>
          <div className="border border-neutral-200 rounded-lg p-2.5 bg-white">
            <div className="text-[10px] font-bold uppercase text-neutral-500">Stale (&gt;{data?.formulaConfig?.staleQuoteDays ?? 14}d)</div>
            <div className="text-base font-black text-amber-800 mt-0.5">{summary.staleCount ?? 0}</div>
          </div>
        </div>

        {/* Formula Configuration Drawer */}
        {showFormulaEditor && formulaDraft && (
          <div className="border border-neutral-200 rounded-xl p-4 bg-neutral-50 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold text-black">Configurable Tax &amp; Dispatch Buffer Formula</span>
              <span className="text-[11px] text-amber-800 font-semibold">
                Dispatch buffer is an internal remote/handling safety buffer (not a ShipGlobal carrier charge)
              </span>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              <label className="space-y-1">
                <span className="text-[11px] font-bold text-neutral-700">GST Percentage (%)</span>
                <input
                  type="number"
                  step="0.5"
                  value={formulaDraft.gstPercent}
                  onChange={(e) => setFormulaDraft({ ...formulaDraft, gstPercent: Number(e.target.value) })}
                  className="w-full px-2.5 py-1.5 bg-white border border-neutral-300 rounded-lg"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-bold text-neutral-700">Dispatch Buffer (INR)</span>
                <input
                  type="number"
                  step="10"
                  value={formulaDraft.dispatchBufferINR}
                  onChange={(e) => setFormulaDraft({ ...formulaDraft, dispatchBufferINR: Number(e.target.value) })}
                  className="w-full px-2.5 py-1.5 bg-white border border-neutral-300 rounded-lg"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-bold text-neutral-700">Stale Quote Alert (Days)</span>
                <input
                  type="number"
                  value={formulaDraft.staleQuoteDays}
                  onChange={(e) => setFormulaDraft({ ...formulaDraft, staleQuoteDays: Number(e.target.value) })}
                  className="w-full px-2.5 py-1.5 bg-white border border-neutral-300 rounded-lg"
                />
              </label>
              <label className="flex items-center gap-2 pt-5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(formulaDraft.gstAppliesToBaseFreight)}
                  onChange={(e) => setFormulaDraft({ ...formulaDraft, gstAppliesToBaseFreight: e.target.checked })}
                />
                <span className="font-semibold text-neutral-800">GST on Base Freight</span>
              </label>
              <label className="flex items-center gap-2 pt-5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(formulaDraft.gstAppliesToAdditionalCharges)}
                  onChange={(e) => setFormulaDraft({ ...formulaDraft, gstAppliesToAdditionalCharges: e.target.checked })}
                />
                <span className="font-semibold text-neutral-800">GST on Add&apos;l Charges</span>
              </label>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={handleSaveFormula}
                disabled={busyKey === "formula"}
                className="px-4 py-1.5 bg-[#2D5A4A] text-white rounded-lg font-bold hover:bg-black cursor-pointer"
              >
                {busyKey === "formula" ? "Saving..." : "Apply Formula Rules"}
              </button>
            </div>
          </div>
        )}

        {/* Dimension Benchmark Switch */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-neutral-100 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-neutral-700">Box Benchmark Scenario:</span>
            <button
              type="button"
              onClick={() => setScenarioView("primary")}
              className={`px-3 py-1.5 rounded-lg font-bold border cursor-pointer ${
                scenarioView === "primary"
                  ? "bg-[#2D5A4A] text-white border-[#2D5A4A]"
                  : "bg-white text-neutral-700 border-neutral-300"
              }`}
            >
              Primary: 35 × 30 × 5 cm (1.05 kg vol)
            </button>
            <button
              type="button"
              onClick={() => setScenarioView("sensitivity")}
              className={`px-3 py-1.5 rounded-lg font-bold border cursor-pointer ${
                scenarioView === "sensitivity"
                  ? "bg-amber-700 text-white border-amber-700"
                  : "bg-white text-neutral-700 border-neutral-300"
              }`}
            >
              Sensitivity: 35 × 30 × 10 cm (2.10 kg vol)
            </button>
          </div>
          <button
            type="button"
            onClick={() => setShowHandwritten((v) => !v)}
            className="text-xs font-bold text-[#2D5A4A] underline cursor-pointer"
          >
            {showHandwritten ? "Hide Handwritten Benchmark Comparison" : "Show Handwritten Benchmark Comparison"}
          </button>
        </div>
      </div>

      {/* Historical Owner Handwritten Comparison */}
      {showHandwritten && handwritten && (
        <div className="border border-amber-200 rounded-xl bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-black text-black flex items-center gap-2">
                <Sparkles size={15} className="text-amber-600" /> Owner Handwritten Reference vs Live Calculated API Rates
              </h4>
              <p className="text-[11px] text-neutral-600">
                Historical handwritten figures are preserved as a read-only comparison baseline (never overwritten). First 6 markets owner avg:{" "}
                <span className="font-bold text-black">{fmtInr(handwritten.sixCountryAverageReferenceINR)}</span> vs live API avg:{" "}
                <span className="font-bold text-[#2D5A4A]">{fmtInr(handwritten.liveSixCountryAverageINR)}</span>.
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-amber-50/70 text-left text-[10px] font-bold uppercase text-neutral-600 border-b border-amber-200">
                  <th className="py-2 px-3">Country</th>
                  <th className="py-2 px-3">Owner Reference</th>
                  <th className="py-2 px-3">Live API Best Value</th>
                  <th className="py-2 px-3">Courier &amp; DDP/DAP</th>
                  <th className="py-2 px-3">Business Rate</th>
                  <th className="py-2 px-3">Diff (INR)</th>
                  <th className="py-2 px-3">Diff (%)</th>
                  <th className="py-2 px-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {(handwritten.comparisons || []).map((c: any) => (
                  <tr key={c.countryCode} className={c.isSpecialHighCost ? "bg-amber-50/30" : "hover:bg-neutral-50"}>
                    <td className="py-2 px-3 font-bold text-black">
                      {c.countryName} <span className="text-neutral-400 font-mono">({c.countryCode})</span>
                      {c.isSpecialHighCost && (
                        <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-bold">
                          Special Exception
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3 font-bold text-neutral-800">{fmtInr(c.ownerReferenceINR)}</td>
                    <td className="py-2 px-3 font-black text-[#2D5A4A]">
                      {fmtInr(c.newlyCalculatedApiRateINR)}
                      {c.apiSubtotalINR !== null && (
                        <div className="text-[10px] font-normal text-neutral-500">
                          Base {c.apiBaseFreightINR} + Add {c.apiAdditionalChargesINR} + GST {c.apiGstINR} + Buf {c.apiDispatchBufferINR}
                        </div>
                      )}
                    </td>
                    <td className="py-2 px-3">
                      <div className="font-semibold text-neutral-800">{c.bestValueService || "—"}</div>
                      <span className={`inline-block mt-0.5 px-1.5 py-0.5 text-[10px] font-bold rounded border ${DDP_BADGE[c.ddpDapStatus] || DDP_BADGE.UNVERIFIED}`}>
                        {c.ddpDapStatus}
                      </span>
                    </td>
                    <td className="py-2 px-3 font-semibold">{fmtInr(c.configuredBusinessRateINR)}</td>
                    <td className={`py-2 px-3 font-bold ${c.differenceINR > 0 ? "text-red-700" : c.differenceINR < 0 ? "text-emerald-700" : "text-neutral-600"}`}>
                      {c.differenceINR === null ? "—" : `${c.differenceINR > 0 ? "+" : ""}${fmtInr(c.differenceINR)}`}
                    </td>
                    <td className="py-2 px-3 font-semibold">
                      {c.differencePercent === null ? "—" : `${c.differencePercent > 0 ? "+" : ""}${c.differencePercent}%`}
                    </td>
                    <td className="py-2 px-3">
                      <span className={`px-2 py-0.5 text-[10px] font-bold rounded border ${VERIFICATION_BADGE[c.verificationStatus] || VERIFICATION_BADGE.UNVERIFIED}`}>
                        {c.verificationStatus}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Search, Filter & Bulk Actions Bar */}
      <div className="border border-neutral-200 rounded-xl bg-white p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-6 gap-2.5 text-xs">
          <div className="md:col-span-2 relative">
            <Search size={14} className="absolute left-3 top-2.5 text-neutral-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search country or ISO code (e.g. France, US, SA)..."
              className="w-full pl-8 pr-3 py-2 border border-neutral-300 rounded-lg focus:outline-none focus:border-[#2D5A4A]"
            />
          </div>
          <select value={groupFilter} onChange={(e) => setGroupFilter(e.target.value)} className="px-2.5 py-2 border border-neutral-300 rounded-lg bg-white">
            <option value="ALL">All Rate Groups</option>
            <option value="ECONOMY">Economy</option>
            <option value="STANDARD">Standard</option>
            <option value="PREMIUM">Premium</option>
            <option value="SPECIAL">Special</option>
          </select>
          <select value={verificationFilter} onChange={(e) => setVerificationFilter(e.target.value)} className="px-2.5 py-2 border border-neutral-300 rounded-lg bg-white">
            <option value="ALL">All Verification</option>
            <option value="VERIFIED">Verified</option>
            <option value="FAILED">Failed</option>
            <option value="UNVERIFIED">Unverified</option>
            <option value="DOMESTIC">Domestic</option>
          </select>
          <select value={ddpFilter} onChange={(e) => setDdpFilter(e.target.value)} className="px-2.5 py-2 border border-neutral-300 rounded-lg bg-white">
            <option value="ALL">All DDP/DAP Terms</option>
            <option value="DDP">DDP Available</option>
            <option value="DAP">DAP Only (Recipient Duties)</option>
          </select>
          <label className="flex items-center gap-2 px-3 py-2 border border-neutral-200 rounded-lg bg-neutral-50 cursor-pointer font-semibold">
            <input type="checkbox" checked={staleOnly} onChange={(e) => setStaleOnly(e.target.checked)} />
            <span>Stale Only</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-neutral-100 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-neutral-700 flex items-center gap-1">
              <Filter size={12} /> Showing {rows.length} of {summary.totalDestinations ?? 195}
            </span>
            <button
              type="button"
              onClick={() => setSelectedCodes(rows.filter((r) => r.countryCode !== "IN").map((r) => r.countryCode))}
              className="px-2.5 py-1 border border-neutral-300 rounded-md font-bold hover:bg-neutral-50 cursor-pointer"
            >
              Select Filtered
            </button>
            {selectedCodes.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => setSelectedCodes([])}
                  className="px-2.5 py-1 border border-neutral-300 rounded-md font-bold hover:bg-neutral-50 cursor-pointer"
                >
                  Clear ({selectedCodes.length})
                </button>
                <button
                  type="button"
                  onClick={() => handleApplyRecommended(selectedCodes)}
                  disabled={busyKey === "apply:rec"}
                  className="px-3 py-1 bg-[#2D5A4A] text-white rounded-md font-bold hover:bg-black cursor-pointer"
                >
                  Apply Recommended Rate ({selectedCodes.length})
                </button>
                <button
                  type="button"
                  onClick={() => handleResearchAll(selectedCodes)}
                  disabled={busyKey === "research:batch" || rateCalcDisabled}
                  className="px-3 py-1 border border-[#2D5A4A] text-[#2D5A4A] rounded-md font-bold hover:bg-[#F3F8EE] cursor-pointer"
                >
                  Refresh Selected
                </button>
              </>
            )}
            <label className="inline-flex items-center gap-1.5 text-[11px] text-neutral-600 ml-1 cursor-pointer">
              <input type="checkbox" checked={overwriteLocked} onChange={(e) => setOverwriteLocked(e.target.checked)} />
              <span>Allow overwrite manual locks</span>
            </label>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
              className="px-3 py-1.5 border border-neutral-300 rounded-lg font-bold hover:bg-neutral-50 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download size={13} /> Export CSV
            </button>
            <button
              type="button"
              onClick={() => setShowCsvImport((v) => !v)}
              className="px-3 py-1.5 border border-neutral-300 rounded-lg font-bold hover:bg-neutral-50 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Upload size={13} /> Import CSV
            </button>
          </div>
        </div>

        {showCsvImport && (
          <div className="p-3 rounded-lg bg-neutral-50 border border-neutral-200 space-y-2 text-xs">
            <div className="font-bold text-black">
              Import CSV Business Rates (headers required: <span className="font-mono">countryCode</span> and <span className="font-mono">businessRatePerKgINR</span>, optional <span className="font-mono">rateGroup,businessEnabled,manualOverrideLocked</span>)
            </div>
            <textarea
              rows={4}
              value={csvImportText}
              onChange={(e) => setCsvImportText(e.target.value)}
              placeholder={"countryCode,businessRatePerKgINR,rateGroup,businessEnabled,manualOverrideLocked\nFR,1892,STANDARD,true,true"}
              className="w-full p-2 border border-neutral-300 rounded-lg font-mono text-[11px] bg-white"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowCsvImport(false)} className="px-3 py-1 border border-neutral-300 rounded font-bold cursor-pointer">
                Cancel
              </button>
              <button type="button" onClick={handleImportCsv} disabled={busyKey === "import"} className="px-3 py-1 bg-[#2D5A4A] text-white rounded font-bold cursor-pointer">
                {busyKey === "import" ? "Importing..." : "Import CSV"}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Main 195-Destination Table */}
      <div className="border border-neutral-200 rounded-xl bg-white overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-xs text-neutral-500 flex items-center justify-center gap-2">
            <Loader2 size={15} className="animate-spin text-[#2D5A4A]" /> Loading 195 destinations from ShipGlobal rate research...
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse min-w-[1400px]">
              <thead>
                <tr className="bg-neutral-50 text-left text-[10px] font-bold uppercase text-neutral-500 border-b border-neutral-200">
                  <th className="py-2.5 px-2.5 w-8"></th>
                  <th className="py-2.5 px-2.5">Country</th>
                  <th className="py-2.5 px-2.5">ISO Code</th>
                  <th className="py-2.5 px-2.5">Test Weight</th>
                  <th className="py-2.5 px-2.5">Dimensions</th>
                  <th className="py-2.5 px-2.5">Volumetric Wt</th>
                  <th className="py-2.5 px-2.5">Billable Wt</th>
                  <th className="py-2.5 px-2.5">Base Freight</th>
                  <th className="py-2.5 px-2.5">Add&apos;l Charges</th>
                  <th className="py-2.5 px-2.5">GST ({data?.formulaConfig?.gstPercent ?? 18}%)</th>
                  <th className="py-2.5 px-2.5">Dispatch Buffer</th>
                  <th className="py-2.5 px-2.5">Final Cost</th>
                  <th className="py-2.5 px-2.5">Best Value Service</th>
                  <th className="py-2.5 px-2.5">Delivery Est.</th>
                  <th className="py-2.5 px-2.5">DDP / DAP</th>
                  <th className="py-2.5 px-2.5">Rate Group</th>
                  <th className="py-2.5 px-2.5">Verification</th>
                  <th className="py-2.5 px-2.5">Last Checked</th>
                  <th className="py-2.5 px-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {rows.map((r) => {
                  const sens = scenarioView === "sensitivity" ? r.sensitivityScenario : null;
                  const sensBest = sens?.bestValueService || null;
                  const dispDim = sens ? sens.dimensionsText : r.dimensionsText;
                  const dispVol = sens ? sens.volumetricWeightKg : r.volumetricWeightKg;
                  const dispBill = sens ? sens.billableWeightKg : r.billableWeightKg;
                  const dispBase = sensBest ? sensBest.baseFreightINR : scenarioView === "primary" ? r.baseFreightINR : null;
                  const dispAdd = sensBest ? sensBest.additionalChargesINR : scenarioView === "primary" ? r.additionalChargesINR : null;
                  const dispGst = sensBest ? sensBest.gstINR : scenarioView === "primary" ? r.gstINR : null;
                  const dispBuf = sensBest ? sensBest.dispatchBufferINR : scenarioView === "primary" ? r.dispatchBufferINR : null;
                  const dispFinal = sensBest ? sensBest.finalCostRoundedINR : scenarioView === "primary" ? r.finalCostRoundedINR : null;
                  const dispService = sensBest ? sensBest.service : scenarioView === "primary" ? r.bestValueServiceName : null;
                  const dispEta = sensBest ? sensBest.estimatedDays : scenarioView === "primary" ? r.deliveryEstimate : null;
                  const checked = selectedCodes.includes(r.countryCode);

                  return (
                    <tr key={r.countryCode} className={`hover:bg-neutral-50/80 ${r.isStale ? "bg-amber-50/20" : ""}`}>
                      <td className="py-2 px-2.5">
                        {r.countryCode !== "IN" && (
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setSelectedCodes((prev) =>
                                e.target.checked ? [...prev, r.countryCode] : prev.filter((x) => x !== r.countryCode)
                              )
                            }
                          />
                        )}
                      </td>
                      <td className="py-2 px-2.5 font-bold text-black">
                        <div className="flex items-center gap-1.5">
                          <span>{r.flag}</span>
                          <span>{r.countryName}</span>
                          {r.manualOverrideLocked && (
                            <span title="Manually locked business rate">
                              <Lock size={11} className="text-[#2D5A4A]" />
                            </span>
                          )}
                        </div>
                        {r.businessRatePerKgINR !== null && (
                          <div className="text-[10px] text-neutral-500 font-normal">
                            Storefront Business Rate: <span className="font-bold text-black">{fmtInr(r.businessRatePerKgINR)}/kg</span>{" "}
                            ({r.businessEnabled ? "Enabled" : "Disabled"})
                          </div>
                        )}
                        {r.sanctionedByPolicy && (
                          <span className="inline-block mt-0.5 text-[9px] px-1.5 py-0.5 rounded bg-red-100 text-red-800 font-bold uppercase">
                            Sanctioned Policy
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-2.5 font-mono font-bold text-neutral-700">{r.countryCode}</td>
                      <td className="py-2 px-2.5">{r.testWeightKg} kg</td>
                      <td className="py-2 px-2.5 text-neutral-600">{dispDim}</td>
                      <td className="py-2 px-2.5">{dispVol} kg</td>
                      <td className="py-2 px-2.5 font-semibold">{dispBill ? `${dispBill} kg` : "—"}</td>
                      <td className="py-2 px-2.5">{fmtInr(dispBase)}</td>
                      <td className="py-2 px-2.5">{fmtInr(dispAdd)}</td>
                      <td className="py-2 px-2.5">{fmtInr(dispGst)}</td>
                      <td className="py-2 px-2.5">{fmtInr(dispBuf)}</td>
                      <td className="py-2 px-2.5 font-black text-[#2D5A4A]">{fmtInr(dispFinal)}</td>
                      <td className="py-2 px-2.5 max-w-[170px]">
                        <div className="font-semibold text-black truncate" title={dispService || ""}>
                          {dispService || "—"}
                        </div>
                        {r.servicesCount > 0 && (
                          <div className="text-[10px] text-neutral-500">{r.servicesCount} options</div>
                        )}
                      </td>
                      <td className="py-2 px-2.5 text-neutral-700">{dispEta || "—"}</td>
                      <td className="py-2 px-2.5">
                        <span className={`px-1.5 py-0.5 text-[10px] font-bold rounded border ${DDP_BADGE[r.ddpDapStatus] || DDP_BADGE.UNVERIFIED}`}>
                          {r.ddpDapStatus}
                        </span>
                      </td>
                      <td className="py-2 px-2.5">
                        <span className={`px-1.5 py-0.5 text-[10px] font-bold rounded border ${GROUP_BADGE[r.rateGroup] || GROUP_BADGE.SPECIAL}`}>
                          {r.rateGroup}
                        </span>
                      </td>
                      <td className="py-2 px-2.5">
                        <span className={`px-1.5 py-0.5 text-[10px] font-bold rounded border ${VERIFICATION_BADGE[r.verificationStatus] || VERIFICATION_BADGE.UNVERIFIED}`}>
                          {r.verificationStatus}
                        </span>
                        {r.isStale && (
                          <div className="text-[9px] text-amber-800 font-bold mt-0.5">Stale quote</div>
                        )}
                      </td>
                      <td className="py-2 px-2.5 text-neutral-500 whitespace-nowrap">{fmtDateShort(r.lastCheckedAt)}</td>
                      <td className="py-2 px-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setCustomPostcode(r.postcodeUsed || "");
                              setInspectRow(r);
                            }}
                            title="View courier breakdown & history"
                            className="p-1.5 rounded border border-neutral-200 hover:bg-neutral-100 cursor-pointer"
                          >
                            <Eye size={12} />
                          </button>
                          {r.countryCode !== "IN" && (
                            <>
                              <button
                                type="button"
                                onClick={() => setEditRow({ ...r, adminNotes: "" })}
                                title="Edit manual business rate"
                                className="p-1.5 rounded border border-neutral-200 hover:bg-neutral-100 cursor-pointer"
                              >
                                <Edit3 size={12} />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRefreshOne(r.countryCode)}
                                disabled={busyKey === `refresh:${r.countryCode}` || rateCalcDisabled}
                                title="Refresh live ShipGlobal quote"
                                className="p-1.5 rounded border border-neutral-200 hover:bg-neutral-100 disabled:opacity-40 cursor-pointer"
                              >
                                <RefreshCw size={12} className={busyKey === `refresh:${r.countryCode}` ? "animate-spin" : ""} />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleDisableCountry(r)}
                                disabled={busyKey === `disable:${r.countryCode}`}
                                title={r.businessEnabled ? "Disable country in storefront" : "Enable country in storefront"}
                                className={`p-1.5 rounded border cursor-pointer ${
                                  r.businessEnabled
                                    ? "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                                    : "border-neutral-200 text-neutral-500 hover:bg-neutral-100"
                                }`}
                              >
                                <Power size={12} />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Inspect Destination Drawer / Modal */}
      {inspectRow && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-neutral-200 max-w-4xl w-full max-h-[88vh] overflow-y-auto p-5 space-y-4 shadow-xl text-xs">
            <div className="flex items-start justify-between gap-3 border-b border-neutral-200 pb-3">
              <div>
                <h4 className="text-base font-black text-black">
                  {inspectRow.flag} {inspectRow.countryName} ({inspectRow.countryCode}) — Courier Comparison &amp; Sensitivity
                </h4>
                <p className="text-[11px] text-neutral-600 mt-0.5">
                  Postcode Used: <span className="font-mono font-bold text-black">{inspectRow.postcodeUsed || "None"}</span> ({inspectRow.postcodeNote}) • Env: <span className="uppercase font-bold">{inspectRow.environment}</span>
                </p>
              </div>
              <button type="button" onClick={() => setInspectRow(null)} className="p-1.5 rounded-lg border border-neutral-200 hover:bg-neutral-100 cursor-pointer">
                <X size={15} />
              </button>
            </div>

            {inspectRow.errorMessage && (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-semibold flex items-center gap-2">
                <AlertTriangle size={14} /> {inspectRow.errorMessage}
              </div>
            )}

            {inspectRow.dapCheaperNote && (
              <div className="p-3 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 font-semibold">
                {inspectRow.dapCheaperNote}
              </div>
            )}

            {/* 3 Classifications Summary */}
            {inspectRow.bestValueService && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {[
                  { title: "Best Value — Recommended", svc: inspectRow.bestValueService, cls: "border-[#7AA05A] bg-[#F3F8EE]" },
                  { title: "Economy (Lowest Valid Cost)", svc: inspectRow.economyService, cls: "border-neutral-300 bg-neutral-50" },
                  { title: "Premium (Fastest Express)", svc: inspectRow.premiumService, cls: "border-violet-200 bg-violet-50/50" }
                ].map((card) => (
                  <div key={card.title} className={`border rounded-xl p-3 space-y-1 ${card.cls}`}>
                    <div className="text-[10px] font-bold uppercase text-neutral-600">{card.title}</div>
                    <div className="font-black text-black">{card.svc?.service || "—"}</div>
                    <div className="text-base font-black text-[#2D5A4A]">{fmtInr(card.svc?.finalCostRoundedINR)}</div>
                    <div className="text-[11px] text-neutral-700">
                      ETA: {card.svc?.estimatedDays || "—"} • {card.svc?.ddpDapLabel}
                    </div>
                    {card.svc?.selectionReason && (
                      <div className="text-[10px] text-neutral-600 pt-1">{card.svc.selectionReason}</div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Re-query with Custom Test Postcode */}
            {inspectRow.countryCode !== "IN" && (
              <div className="flex flex-wrap items-center gap-2 p-3 rounded-xl bg-neutral-50 border border-neutral-200">
                <span className="font-bold text-black">Test Different Postcode:</span>
                <input
                  type="text"
                  value={customPostcode}
                  onChange={(e) => setCustomPostcode(e.target.value)}
                  className="px-2.5 py-1.5 bg-white border border-neutral-300 rounded-lg font-mono w-40"
                />
                <button
                  type="button"
                  onClick={() => handleRefreshOne(inspectRow.countryCode, customPostcode)}
                  disabled={busyKey === `refresh:${inspectRow.countryCode}` || rateCalcDisabled}
                  className="px-3 py-1.5 bg-[#2D5A4A] text-white rounded-lg font-bold cursor-pointer disabled:opacity-40"
                >
                  {busyKey === `refresh:${inspectRow.countryCode}` ? "Refreshing..." : "Query Live Rate"}
                </button>
              </div>
            )}

            {/* Sensitivity 35x30x10 diff */}
            {inspectRow.sensitivityScenario?.bestValueService && (
              <div className="p-3 rounded-xl border border-amber-200 bg-amber-50/40 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-amber-950">35 × 30 × 10 cm Sensitivity (2.10 kg Volumetric): </span>
                  <span className="font-black text-black">
                    {inspectRow.sensitivityScenario.bestValueService.service} — {fmtInr(inspectRow.sensitivityScenario.bestValueService.finalCostRoundedINR)}
                  </span>{" "}
                  (Billed: {inspectRow.sensitivityScenario.billableWeightKg} kg)
                </div>
                {inspectRow.finalCostRoundedINR !== null && (
                  <span className="font-bold text-amber-900">
                    +{fmtInr(inspectRow.sensitivityScenario.bestValueService.finalCostRoundedINR - inspectRow.finalCostRoundedINR)} vs 35×30×5 cm
                  </span>
                )}
              </div>
            )}

            {/* All Carrier Breakdown Table */}
            <div className="overflow-x-auto border border-neutral-200 rounded-xl">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-neutral-50 text-left text-[10px] font-bold uppercase text-neutral-500 border-b border-neutral-200">
                    <th className="py-2 px-3">Courier Service</th>
                    <th className="py-2 px-3">Class</th>
                    <th className="py-2 px-3">Base</th>
                    <th className="py-2 px-3">Add&apos;l</th>
                    <th className="py-2 px-3">Subtotal</th>
                    <th className="py-2 px-3">GST</th>
                    <th className="py-2 px-3">Buffer</th>
                    <th className="py-2 px-3">Final Cost</th>
                    <th className="py-2 px-3">ETA</th>
                    <th className="py-2 px-3">DDP/DAP &amp; Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {(inspectRow.evaluatedServices || []).map((svc: any) => (
                    <tr key={svc.service}>
                      <td className="py-2 px-3 font-bold text-black">{svc.service}</td>
                      <td className="py-2 px-3">
                        <div className="flex flex-wrap gap-1">
                          {(svc.classifications || []).map((cls: string) => (
                            <span key={cls} className="px-1.5 py-0.5 text-[9px] font-bold rounded bg-[#F3F8EE] text-[#2D5A4A] border border-[#7AA05A]">
                              {cls}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="py-2 px-3">{fmtInr(svc.baseFreightINR)}</td>
                      <td className="py-2 px-3">{fmtInr(svc.additionalChargesINR)}</td>
                      <td className="py-2 px-3 font-semibold">{fmtInr(svc.subtotalINR)}</td>
                      <td className="py-2 px-3">{fmtInr(svc.gstINR)}</td>
                      <td className="py-2 px-3">{fmtInr(svc.dispatchBufferINR)}</td>
                      <td className="py-2 px-3 font-black text-[#2D5A4A]">{fmtInr(svc.finalCostINR)}</td>
                      <td className="py-2 px-3">{svc.estimatedDays || "—"}</td>
                      <td className="py-2 px-3 max-w-[220px]">
                        <span className={`inline-block px-1.5 py-0.5 text-[9px] font-bold rounded border ${DDP_BADGE[svc.ddpDapStatus] || DDP_BADGE.UNVERIFIED}`}>
                          {svc.ddpDapStatus}
                        </span>
                        {svc.notes && <div className="text-[10px] text-neutral-600 mt-0.5">{svc.notes}</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Manual Business Rate Override Modal */}
      {editRow && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-neutral-200 max-w-md w-full p-5 space-y-4 shadow-xl text-xs">
            <div className="flex items-center justify-between border-b border-neutral-200 pb-2">
              <h4 className="text-sm font-black text-black">
                Edit Business Rate — {editRow.countryName} ({editRow.countryCode})
              </h4>
              <button type="button" onClick={() => setEditRow(null)} className="p-1 rounded hover:bg-neutral-100 cursor-pointer">
                <X size={14} />
              </button>
            </div>
            <div className="space-y-3">
              <div className="p-2.5 rounded-lg bg-neutral-50 border border-neutral-200 text-[11px]">
                Live API Best Value Benchmark: <span className="font-bold text-[#2D5A4A]">{fmtInr(editRow.finalCostRoundedINR)}</span> ({editRow.bestValueServiceName || "Unverified"})
              </div>
              <label className="block space-y-1">
                <span className="font-bold text-neutral-700">Approved Storefront Rate / kg (INR)</span>
                <input
                  type="number"
                  value={editRow.businessRatePerKgINR ?? editRow.finalCostRoundedINR ?? ""}
                  onChange={(e) => setEditRow({ ...editRow, businessRatePerKgINR: e.target.value })}
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg font-bold"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-bold text-neutral-700">Rate Group</span>
                <select
                  value={editRow.rateGroup === "DOMESTIC" ? "SPECIAL" : editRow.rateGroup}
                  onChange={(e) => setEditRow({ ...editRow, rateGroup: e.target.value })}
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white"
                >
                  <option value="ECONOMY">Economy</option>
                  <option value="STANDARD">Standard</option>
                  <option value="PREMIUM">Premium</option>
                  <option value="SPECIAL">Special</option>
                </select>
              </label>
              <div className="flex items-center gap-4 pt-1">
                <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold">
                  <input
                    type="checkbox"
                    checked={Boolean(editRow.businessEnabled)}
                    onChange={(e) => setEditRow({ ...editRow, businessEnabled: e.target.checked })}
                  />
                  <span>Enable in Checkout</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold">
                  <input
                    type="checkbox"
                    checked={editRow.manualOverrideLocked !== false}
                    onChange={(e) => setEditRow({ ...editRow, manualOverrideLocked: e.target.checked })}
                  />
                  <span>Lock Manual Override</span>
                </label>
              </div>
              <label className="block space-y-1">
                <span className="font-bold text-neutral-700">Admin Note / Audit Reason</span>
                <input
                  type="text"
                  value={editRow.adminNotes || ""}
                  onChange={(e) => setEditRow({ ...editRow, adminNotes: e.target.value })}
                  placeholder="Reason for manual override..."
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-neutral-200">
              <button type="button" onClick={() => setEditRow(null)} className="px-3 py-2 border border-neutral-300 rounded-lg font-bold cursor-pointer">
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveManualEdit}
                disabled={busyKey === "save:edit"}
                className="px-4 py-2 bg-[#2D5A4A] text-white rounded-lg font-bold hover:bg-black cursor-pointer"
              >
                {busyKey === "save:edit" ? "Saving..." : "Save Protected Override"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
