import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, ShieldCheck, TrendingDown, TrendingUp } from "lucide-react";

interface Props {
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  activeEnvironment: "sandbox" | "production";
  notify: (type: "success" | "error" | "warn", text: string) => void;
}

function fmtInr(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return "—";
  return `₹${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

export const ShipGlobalProfitabilityTab: React.FC<Props> = ({
  adminFetch,
  activeEnvironment,
  notify
}) => {
  const [envFilter, setEnvFilter] = useState<"production" | "sandbox">(activeEnvironment || "production");
  const [countryFilter, setCountryFilter] = useState("ALL");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [report, setReport] = useState<any>(null);
  const [cfgDraft, setCfgDraft] = useState<any>(null);

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ environment: envFilter, countryCode: countryFilter, limit: "80" });
      const res = await adminFetch(`/api/admin/shipglobal/profitability?${qs.toString()}`);
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success) {
        setReport(json);
        if (json.formulaConfig) setCfgDraft(json.formulaConfig);
      } else {
        notify("error", json.message || "Failed to load Order Profitability report.");
      }
    } catch (err: any) {
      notify("error", err?.message || "Unable to fetch profitability report.");
    } finally {
      setLoading(false);
    }
  }, [adminFetch, envFilter, countryFilter, notify]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const handleSaveThresholds = async () => {
    if (!cfgDraft) return;
    setSaving(true);
    try {
      const res = await adminFetch("/api/admin/shipglobal/global-rates/formula", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cfgDraft)
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to update profitability settings.");
      notify("success", "Saved margin & safety buffer thresholds.");
      await loadReport();
    } catch (err: any) {
      notify("error", err.message);
    } finally {
      setSaving(false);
    }
  };

  const totals = report?.totals || {};
  const rows: any[] = report?.rows || [];

  return (
    <div className="space-y-5">
      <div className="border border-neutral-200 rounded-xl bg-white p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-black text-black flex items-center gap-2">
              <ShieldCheck size={17} className="text-[#2D5A4A]" /> Internal Order Profitability, Shipping Recovery &amp; Margin Guard
            </h3>
            <p className="text-xs text-neutral-600 mt-0.5">
              Compares customer shipping recovery against booked courier cost (or researched API benchmark when unbooked), GST, payment processing fees, and FX spread.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-neutral-300 bg-neutral-50 p-0.5 text-xs font-bold">
              {(["production", "sandbox"] as const).map((e) => (
                <button
                  key={e}
                  type="button"
                  onClick={() => setEnvFilter(e)}
                  className={`px-3 py-1.5 rounded-md uppercase cursor-pointer ${
                    envFilter === e ? "bg-[#2D5A4A] text-white" : "text-neutral-700"
                  }`}
                >
                  {e}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={countryFilter === "ALL" ? "" : countryFilter}
              onChange={(e) => setCountryFilter(e.target.value.trim().toUpperCase() || "ALL")}
              placeholder="Country ISO (e.g. US)"
              className="px-2.5 py-1.5 border border-neutral-300 rounded-lg text-xs font-mono w-36"
            />
            <button
              type="button"
              onClick={loadReport}
              className="px-3 py-1.5 border border-neutral-300 rounded-lg text-xs font-bold hover:bg-neutral-50 inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw size={12} /> Refresh
            </button>
          </div>
        </div>

        {/* Portfolio Totals */}
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-2.5 text-xs">
          <div className="border border-neutral-200 rounded-lg p-3 bg-neutral-50">
            <div className="text-[10px] font-bold uppercase text-neutral-500">Orders Analysed</div>
            <div className="text-base font-black text-black mt-0.5">{totals.orderCount ?? 0}</div>
            <div className="text-[10px] text-neutral-500">Int&apos;l: {totals.internationalCount ?? 0}</div>
          </div>
          <div className="border border-neutral-200 rounded-lg p-3 bg-white">
            <div className="text-[10px] font-bold uppercase text-neutral-500">Selling Revenue</div>
            <div className="text-base font-black text-black mt-0.5">{fmtInr(totals.totalSellingPriceINR)}</div>
          </div>
          <div className="border border-neutral-200 rounded-lg p-3 bg-white">
            <div className="text-[10px] font-bold uppercase text-neutral-500">Est. Recovery</div>
            <div className="text-base font-black text-black mt-0.5">{fmtInr(totals.totalEstimatedRecoveryINR)}</div>
          </div>
          <div className="border border-neutral-200 rounded-lg p-3 bg-white">
            <div className="text-[10px] font-bold uppercase text-neutral-500">Courier + GST Cost</div>
            <div className="text-base font-black text-black mt-0.5">{fmtInr(totals.totalCourierCostINR)}</div>
          </div>
          <div className={`border rounded-lg p-3 ${(totals.totalShippingSurplusINR ?? 0) >= 0 ? "border-emerald-200 bg-emerald-50" : "border-red-200 bg-red-50"}`}>
            <div className="text-[10px] font-bold uppercase text-neutral-600">Shipping Surplus</div>
            <div className="text-base font-black mt-0.5 flex items-center gap-1">
              {(totals.totalShippingSurplusINR ?? 0) >= 0 ? <TrendingUp size={14} className="text-emerald-700" /> : <TrendingDown size={14} className="text-red-700" />}
              {fmtInr(totals.totalShippingSurplusINR)}
            </div>
          </div>
          <div className="border border-red-200 rounded-lg p-3 bg-red-50">
            <div className="text-[10px] font-bold uppercase text-red-700">Shortfall Orders</div>
            <div className="text-base font-black text-red-800 mt-0.5">{totals.shortfallOrdersCount ?? 0}</div>
          </div>
          <div className="border border-amber-200 rounded-lg p-3 bg-amber-50">
            <div className="text-[10px] font-bold uppercase text-amber-800">Below Min Margin</div>
            <div className="text-base font-black text-amber-900 mt-0.5">{totals.belowMarginOrdersCount ?? 0}</div>
          </div>
        </div>

        {/* Configurable Safety Buffer & Margin Thresholds */}
        {cfgDraft && (
          <div className="border border-neutral-200 rounded-xl p-3.5 bg-neutral-50 grid grid-cols-2 md:grid-cols-6 gap-2.5 text-xs items-end">
            <label className="space-y-1">
              <span className="text-[10px] font-bold uppercase text-neutral-600">Min Margin Warning (%)</span>
              <input
                type="number"
                value={cfgDraft.minMarginPercent}
                onChange={(e) => setCfgDraft({ ...cfgDraft, minMarginPercent: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 bg-white border border-neutral-300 rounded-lg"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] font-bold uppercase text-neutral-600">Safety Buffer (INR)</span>
              <input
                type="number"
                value={cfgDraft.profitabilitySafetyBufferINR}
                onChange={(e) => setCfgDraft({ ...cfgDraft, profitabilitySafetyBufferINR: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 bg-white border border-neutral-300 rounded-lg"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] font-bold uppercase text-neutral-600">Dom. Fee Est (%)</span>
              <input
                type="number"
                step="0.25"
                value={cfgDraft.estimatedDomesticPaymentFeePercent}
                onChange={(e) => setCfgDraft({ ...cfgDraft, estimatedDomesticPaymentFeePercent: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 bg-white border border-neutral-300 rounded-lg"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] font-bold uppercase text-neutral-600">Int&apos;l Fee Est (%)</span>
              <input
                type="number"
                step="0.25"
                value={cfgDraft.estimatedInternationalPaymentFeePercent}
                onChange={(e) => setCfgDraft({ ...cfgDraft, estimatedInternationalPaymentFeePercent: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 bg-white border border-neutral-300 rounded-lg"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] font-bold uppercase text-neutral-600">FX Spread Est (%)</span>
              <input
                type="number"
                step="0.25"
                value={cfgDraft.estimatedFxSpreadPercent}
                onChange={(e) => setCfgDraft({ ...cfgDraft, estimatedFxSpreadPercent: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 bg-white border border-neutral-300 rounded-lg"
              />
            </label>
            <button
              type="button"
              onClick={handleSaveThresholds}
              disabled={saving}
              className="px-3 py-2 bg-[#2D5A4A] text-white rounded-lg font-bold hover:bg-black cursor-pointer"
            >
              {saving ? "Saving..." : "Save Guardrails"}
            </button>
          </div>
        )}
      </div>

      {/* Per-Order Table */}
      <div className="border border-neutral-200 rounded-xl bg-white overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-xs text-neutral-500 flex items-center justify-center gap-2">
            <Loader2 size={14} className="animate-spin text-[#2D5A4A]" /> Calculating order margins...
          </div>
        ) : rows.length === 0 ? (
          <div className="p-8 text-center text-xs text-neutral-500">No orders matched the selected filter.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse min-w-[1150px]">
              <thead>
                <tr className="bg-neutral-50 text-left text-[10px] font-bold uppercase text-neutral-500 border-b border-neutral-200">
                  <th className="py-2.5 px-3">Order</th>
                  <th className="py-2.5 px-3">Country</th>
                  <th className="py-2.5 px-3">Selling Price</th>
                  <th className="py-2.5 px-3">Base COGS</th>
                  <th className="py-2.5 px-3">Ship Recovery</th>
                  <th className="py-2.5 px-3">Courier Cost + GST</th>
                  <th className="py-2.5 px-3">Payment Fee</th>
                  <th className="py-2.5 px-3">FX Diff</th>
                  <th className="py-2.5 px-3">Ship Surplus / Shortfall</th>
                  <th className="py-2.5 px-3">Order Margin</th>
                  <th className="py-2.5 px-3">Warnings</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {rows.map((r) => (
                  <tr key={r.orderNumber} className="hover:bg-neutral-50">
                    <td className="py-2 px-3 font-mono font-bold text-black">
                      #{r.orderNumber}
                      {r.isCodTestOrder && (
                        <span className="ml-1.5 text-[9px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-bold">
                          COD TEST
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3 font-semibold">{r.countryCode}</td>
                    <td className="py-2 px-3 font-bold">{fmtInr(r.sellingPriceINR)}</td>
                    <td className="py-2 px-3 text-neutral-600">
                      {r.baseProductCostINR !== null ? fmtInr(r.baseProductCostINR) : "Unrecorded"}
                    </td>
                    <td className="py-2 px-3 font-semibold text-[#2D5A4A]">{fmtInr(r.estimatedShippingRecoveryINR)}</td>
                    <td className="py-2 px-3">
                      <div className="font-bold">{fmtInr(r.actualCourierTotalCostINR)}</div>
                      <div className="text-[9px] text-neutral-500">
                        {r.courierCostSource === "ACTUAL_BOOKED"
                          ? "Actual Booked"
                          : r.courierCostSource === "ESTIMATED_FROM_RESEARCH"
                            ? "Researched API Est."
                            : "No quote"}
                      </div>
                    </td>
                    <td className="py-2 px-3">
                      {fmtInr(r.paymentProcessingFeesINR)}
                      <div className="text-[9px] text-neutral-400">{r.paymentFeeSource}</div>
                    </td>
                    <td className="py-2 px-3">{fmtInr(r.currencyConversionDiffINR)}</td>
                    <td className={`py-2 px-3 font-bold ${(r.shippingSurplusOrShortfallINR ?? 0) < 0 ? "text-red-700" : "text-emerald-700"}`}>
                      {r.shippingSurplusOrShortfallINR === null
                        ? "—"
                        : `${r.shippingSurplusOrShortfallINR > 0 ? "+" : ""}${fmtInr(r.shippingSurplusOrShortfallINR)}`}
                    </td>
                    <td className="py-2 px-3 font-bold">
                      {r.estimatedOrderMarginINR !== null ? fmtInr(r.estimatedOrderMarginINR) : fmtInr(r.netRevenueAfterShippingFeesINR)}
                      <div className="text-[10px] text-neutral-500">
                        {r.marginPercent}% {r.estimatedOrderMarginINR === null ? "(ex-COGS)" : "(net)"}
                      </div>
                    </td>
                    <td className="py-2 px-3">
                      <div className="flex flex-wrap gap-1">
                        {r.warnings.length === 0 ? (
                          <span className="inline-flex items-center gap-0.5 text-[10px] text-emerald-700 font-bold">
                            <CheckCircle2 size={11} /> Healthy
                          </span>
                        ) : (
                          r.warnings.map((w: string) => (
                            <span
                              key={w}
                              className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[9px] font-bold rounded border ${
                                w === "SHIPPING_SHORTFALL" || w === "BELOW_MIN_MARGIN"
                                  ? "bg-red-50 text-red-700 border-red-200"
                                  : "bg-amber-50 text-amber-800 border-amber-200"
                              }`}
                            >
                              <AlertTriangle size={9} /> {w.replace(/_/g, " ")}
                            </span>
                          ))
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
