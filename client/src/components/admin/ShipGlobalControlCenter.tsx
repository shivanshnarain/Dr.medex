import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  Box,
  Calculator,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  Globe,
  Layers,
  Loader2,
  Lock,
  Package,
  Plus,
  Power,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Terminal,
  Trash2,
  Truck,
  Upload,
  X,
  XCircle
} from "lucide-react";

type SectionKey = "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H" | "I" | "J";

interface Props {
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  providerIncidents?: any[];
  onRefreshParent?: () => void;
}

const SECTIONS: { key: SectionKey; code: string; label: string; icon: React.ReactNode }[] = [
  { key: "A", code: "A", label: "Overview", icon: <Activity size={13} /> },
  { key: "B", code: "B", label: "Environments", icon: <Server size={13} /> },
  { key: "C", code: "C", label: "5 API Controls", icon: <Power size={13} /> },
  { key: "D", code: "D", label: "Country Pricing", icon: <Globe size={13} /> },
  { key: "E", code: "E", label: "Weight Groups", icon: <Layers size={13} /> },
  { key: "F", code: "F", label: "Dimensions & Rules", icon: <Box size={13} /> },
  { key: "G", code: "G", label: "Rate Logs", icon: <Calculator size={13} /> },
  { key: "H", code: "H", label: "Shipment Operations", icon: <Truck size={13} /> },
  { key: "I", code: "I", label: "Error Logs", icon: <Terminal size={13} /> },
  { key: "J", code: "J", label: "API Health & Tests", icon: <ShieldCheck size={13} /> }
];

const API_LIST: { key: "rateCalculator" | "addOrder" | "getLabel" | "cancelOrder" | "tracking"; name: string; endpoint: string; note: string }[] = [
  { key: "rateCalculator", name: "1. Rate Calculator", endpoint: "POST /apiv1/rates/calculate", note: "Read-only carrier rate quotes (retry-safe, 15m cache)" },
  { key: "addOrder", name: "2. Add Order", endpoint: "POST /apiv1/order/add", note: "Create ShipGlobal shipment (idempotency-guarded, no blind retry)" },
  { key: "getLabel", name: "3. Pay & Get Label", endpoint: "POST /apiv1/order/getLabel", note: "Fetch printable shipping label URL / PDF" },
  { key: "cancelOrder", name: "4. Cancel & Refund Order", endpoint: "POST /apiv1/order/cancelRefundOrder", note: "Cancel ShipGlobal booking independently from payment refund" },
  { key: "tracking", name: "5. Tracking", endpoint: "POST /apiv1/tools/tracking", note: "Live scan history & tracking status (60s TTL cache)" }
];

function fmtDate(iso?: string | null): string {
  if (!iso) return "Never";
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return String(iso);
  }
}

export const ShipGlobalControlCenter: React.FC<Props> = ({
  adminFetch,
  providerIncidents = [],
  onRefreshParent
}) => {
  const [activeSection, setActiveSection] = useState<SectionKey>("A");
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: "success" | "error" | "warn"; text: string } | null>(null);

  const [overview, setOverview] = useState<any>(null);
  const [logs, setLogs] = useState<any[]>([]);
  const [logEnvFilter, setLogEnvFilter] = useState<string>("ALL");
  const [logOpFilter, setLogOpFilter] = useState<string>("ALL");
  const [logSearch, setLogSearch] = useState<string>("");

  // Country pricing state
  const [countrySearch, setCountrySearch] = useState("");
  const [countryGroupFilter, setCountryGroupFilter] = useState("ALL");
  const [countryEnabledFilter, setCountryEnabledFilter] = useState("ALL");
  const [selectedCountryCodes, setSelectedCountryCodes] = useState<string[]>([]);
  const [bulkGroup, setBulkGroup] = useState("MEDIUM_COST");
  const [bulkRateINR, setBulkRateINR] = useState("");
  const [editingCountry, setEditingCountry] = useState<any | null>(null);
  const [probePostcodeByCode, setProbePostcodeByCode] = useState<Record<string, string>>({
    US: "10001",
    FR: "75001",
    CA: "M5V2T6",
    DE: "10115",
    GB: "SW1A1AA",
    AE: "00000"
  });
  const [probeResults, setProbeResults] = useState<any | null>(null);
  const [showCsvImport, setShowCsvImport] = useState(false);
  const [csvImportText, setCsvImportText] = useState("");

  // Pricing Preview tool
  const [previewCountry, setPreviewCountry] = useState("US");
  const [previewProductId, setPreviewProductId] = useState("");
  const [previewWeightGroup, setPreviewWeightGroup] = useState("");
  const [previewWeightKg, setPreviewWeightKg] = useState("2");
  const [previewQty, setPreviewQty] = useState("1");
  const [previewLen, setPreviewLen] = useState("35");
  const [previewBrd, setPreviewBrd] = useState("30");
  const [previewHgt, setPreviewHgt] = useState("5");
  const [previewCurr, setPreviewCurr] = useState("USD");
  const [previewResult, setPreviewResult] = useState<any | null>(null);

  // Product weight classification state
  const [prodAudit, setProdAudit] = useState<{ summary: any; products: any[] }>({ summary: {}, products: [] });
  const [prodSearch, setProdSearch] = useState("");
  const [prodCategory, setProdCategory] = useState("ALL");
  const [prodGroup, setProdGroup] = useState("ALL");
  const [prodIncompleteOnly, setProdIncompleteOnly] = useState(false);
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [assignTargetGroup, setAssignTargetGroup] = useState<"GROUP_A" | "GROUP_B" | "GROUP_C" | "UNASSIGNED">("GROUP_A");
  const [assignFeedback, setAssignFeedback] = useState<any | null>(null);

  // Packaging rules draft
  const [pkgDraft, setPkgDraft] = useState<any>(null);

  // API Testing state
  const [testTrackingInput, setTestTrackingInput] = useState("");
  const [testCountryInput, setTestCountryInput] = useState("US");
  const [testPostcodeInput, setTestPostcodeInput] = useState("10001");
  const [testWeightInput, setTestWeightInput] = useState("1");
  const [apiTestResult, setApiTestResult] = useState<any | null>(null);

  // Section H Shipment Operations filters + booking helper
  const [shipSearch, setShipSearch] = useState("");
  const [shipQueue, setShipQueue] = useState("ALL");
  const [shipType, setShipType] = useState("ALL");
  const [shipStatus, setShipStatus] = useState("ALL");
  const [shipCountry, setShipCountry] = useState("ALL");
  const [shipEnv, setShipEnv] = useState("ALL");
  const [shipGroup, setShipGroup] = useState("ALL");
  const [shipDateFrom, setShipDateFrom] = useState("");
  const [shipDateTo, setShipDateTo] = useState("");
  const [shipmentsData, setShipmentsData] = useState<{ metrics: any; shipments: any[] }>({ metrics: {}, shipments: [] });
  const [bookingOrderNum, setBookingOrderNum] = useState<string | null>(null);
  const [bookingRates, setBookingRates] = useState<any[]>([]);
  const [bookingService, setBookingService] = useState<string>("");

  const notify = (type: "success" | "error" | "warn", text: string) => {
    setBanner({ type, text });
  };

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const [ovRes, prRes, logRes] = await Promise.all([
        adminFetch("/api/admin/shipglobal/overview"),
        adminFetch("/api/admin/shipglobal/products/classification"),
        adminFetch("/api/admin/shipglobal/logs?limit=150")
      ]);
      const ovJson = await ovRes.json().catch(() => ({}));
      const prJson = await prRes.json().catch(() => ({}));
      const logJson = await logRes.json().catch(() => ({}));
      if (ovRes.ok && ovJson.success) {
        setOverview(ovJson);
        setPkgDraft(ovJson.config?.packagingRules || null);
        if (ovJson.shipmentsDashboard) setShipmentsData(ovJson.shipmentsDashboard);
      }
      if (prRes.ok && prJson.success) {
        setProdAudit({ summary: prJson.summary || {}, products: prJson.products || [] });
      }
      if (logRes.ok && logJson.success) {
        setLogs(logJson.logs || []);
      }
    } catch (err: any) {
      notify("error", err?.message || "Failed to load ShipGlobal Control Center.");
    } finally {
      setLoading(false);
    }
  }, [adminFetch]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const loadShipmentsFiltered = useCallback(async () => {
    setBusyKey("shipments");
    try {
      const qs = new URLSearchParams();
      if (shipSearch.trim()) qs.set("search", shipSearch.trim());
      if (shipQueue !== "ALL") qs.set("queue", shipQueue);
      if (shipType !== "ALL") qs.set("shippingType", shipType);
      if (shipStatus !== "ALL") qs.set("status", shipStatus);
      if (shipCountry !== "ALL") qs.set("country", shipCountry);
      if (shipEnv !== "ALL") qs.set("environment", shipEnv);
      if (shipGroup !== "ALL") qs.set("weightGroup", shipGroup);
      if (shipDateFrom) qs.set("dateFrom", shipDateFrom);
      if (shipDateTo) qs.set("dateTo", shipDateTo);
      const res = await adminFetch(`/api/admin/orders/shipments/overview?${qs.toString()}`);
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success) {
        setShipmentsData({ metrics: json.metrics || {}, shipments: json.shipments || [] });
      }
    } finally {
      setBusyKey(null);
    }
  }, [adminFetch, shipSearch, shipQueue, shipType, shipStatus, shipCountry, shipEnv, shipGroup, shipDateFrom, shipDateTo]);

  useEffect(() => {
    if (activeSection === "H") {
      loadShipmentsFiltered();
    }
  }, [activeSection, loadShipmentsFiltered]);

  const handleSetActiveEnvironment = async (envName: "sandbox" | "production") => {
    setBusyKey(`env:${envName}`);
    try {
      const res = await adminFetch("/api/admin/shipglobal/environment", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ environment: envName })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Unable to update ShipGlobal active environment.");
      notify("success", `Active server ShipGlobal environment switched to ${envName.toUpperCase()}.`);
      await loadOverview();
      onRefreshParent?.();
    } catch (err: any) {
      notify("error", err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleMaster = async (enabled: boolean) => {
    setBusyKey("master");
    try {
      const res = await adminFetch("/api/admin/shipglobal/master-switch", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to toggle ShipGlobal master switch.");
      notify("success", `ShipGlobal Master Switch ${enabled ? "ENABLED" : "DISABLED"}.`);
      await loadOverview();
    } catch (err: any) {
      notify("error", err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleApiSwitch = async (apiKey: string, enabled: boolean) => {
    setBusyKey(`sw:${apiKey}`);
    try {
      const res = await adminFetch(`/api/admin/shipglobal/api-switches/${encodeURIComponent(apiKey)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to toggle API switch.");
      notify("success", `${apiKey} ${enabled ? "enabled" : "disabled"} cleanly.`);
      await loadOverview();
    } catch (err: any) {
      notify("error", err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleTestApi = async (apiKey: string, environment: "sandbox" | "production") => {
    setBusyKey(`test:${apiKey}:${environment}`);
    try {
      const res = await adminFetch("/api/admin/shipglobal/test-api", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          apiKey,
          environment,
          countryIsoCode2: testCountryInput,
          postcode: testPostcodeInput,
          packageWeightKg: Number(testWeightInput) || 1,
          tracking: testTrackingInput.trim()
        })
      });
      const json = await res.json().catch(() => ({}));
      setApiTestResult({ apiKey, environment, status: res.status, ...json });
      if (!res.ok || !json.success) {
        notify("error", `${apiKey} (${environment}): ${json.message || "Test failed"}`);
      } else {
        notify("success", `${apiKey} (${environment}): ${json.verificationMode || "Verified"}`);
      }
      await loadOverview();
    } catch (err: any) {
      notify("error", err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveCountry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCountry) return;
    setBusyKey("saveCountry");
    try {
      const res = await adminFetch("/api/admin/shipglobal/countries", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editingCountry)
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to save country pricing.");
      setEditingCountry(null);
      notify("success", `Saved business pricing for ${json.country?.countryName} (${json.country?.countryCode}).`);
      await loadOverview();
    } catch (err: any) {
      notify("error", err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteCountry = async (code: string) => {
    if (!window.confirm(`Delete country pricing rule for ${code}? Unconfigured destinations will require manual quotes.`)) return;
    setBusyKey(`del:${code}`);
    try {
      const res = await adminFetch(`/api/admin/shipglobal/countries/${encodeURIComponent(code)}`, { method: "DELETE" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Delete failed.");
      notify("success", `Removed pricing rule for ${code}.`);
      await loadOverview();
    } catch (err: any) {
      notify("error", err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleBulkCountryUpdate = async (patch: { pricingGroup?: string; ratePerKgINR?: number; enabled?: boolean }) => {
    if (selectedCountryCodes.length === 0) return;
    setBusyKey("bulkCountries");
    try {
      const res = await adminFetch("/api/admin/shipglobal/countries/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ countryCodes: selectedCountryCodes, ...patch })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Bulk update failed.");
      setSelectedCountryCodes([]);
      notify("success", `Updated ${json.updatedCount} country pricing rule(s).`);
      await loadOverview();
    } catch (err: any) {
      notify("error", err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleProbeCountryRate = async (code: string) => {
    const postcode = probePostcodeByCode[code] || window.prompt(`Enter a valid destination postcode for ${code} to query live ShipGlobal API rates:`, "10001") || "";
    if (!postcode.trim()) return;
    setProbePostcodeByCode((p) => ({ ...p, [code]: postcode.trim() }));
    setBusyKey(`probe:${code}`);
    try {
      const env = overview?.config?.activeEnvironment || "production";
      const res = await adminFetch(`/api/admin/shipglobal/countries/${encodeURIComponent(code)}/probe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ postcode: postcode.trim(), packageWeightKg: 1, environment: env })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Live ShipGlobal probe failed.");
      setProbeResults(json);
      notify("success", `Live ${env} probe for ${code} (${postcode.trim()}) returned ${json.services?.length || 0} rate(s). Reference updated without modifying your business rate.`);
      await loadOverview();
    } catch (err: any) {
      notify("error", err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleExportCountryCsv = async () => {
    const res = await adminFetch("/api/admin/shipglobal/countries/export");
    if (!res.ok) return notify("error", "Country CSV export failed.");
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `shipglobal-country-pricing-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportCountryCsv = async () => {
    if (!csvImportText.trim()) return;
    setBusyKey("csvImport");
    try {
      const res = await adminFetch("/api/admin/shipglobal/countries/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csvText: csvImportText })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "CSV import failed.");
      setShowCsvImport(false);
      setCsvImportText("");
      notify("success", `Imported ${json.importedCount} country row(s).`);
      await loadOverview();
    } catch (err: any) {
      notify("error", err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleRunPreview = async () => {
    setBusyKey("preview");
    try {
      const res = await adminFetch("/api/admin/shipglobal/preview-pricing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          countryCode: previewCountry,
          productId: previewProductId || undefined,
          weightGroup: previewWeightGroup || undefined,
          packedWeightKg: previewProductId ? undefined : Number(previewWeightKg) || 0,
          quantity: Number(previewQty) || 1,
          lengthCm: Number(previewLen) || undefined,
          breadthCm: Number(previewBrd) || undefined,
          heightCm: Number(previewHgt) || undefined,
          currency: previewCurr
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Preview failed.");
      setPreviewResult(json.preview);
    } catch (err: any) {
      notify("error", err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleAssignProducts = async () => {
    if (selectedProductIds.length === 0) return notify("warn", "Select at least one product to assign.");
    setBusyKey("assignGroup");
    try {
      const res = await adminFetch("/api/admin/shipglobal/products/assign-group", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productIds: selectedProductIds, weightGroup: assignTargetGroup })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Weight group assignment failed.");
      setAssignFeedback(json);
      setSelectedProductIds([]);
      notify(
        json.rejected?.length ? "warn" : "success",
        `Assigned ${json.assigned?.length || 0} product(s) to ${assignTargetGroup}.${json.rejected?.length ? ` ${json.rejected.length} rejected due to weight boundary mismatch.` : ""}`
      );
      await loadOverview();
    } catch (err: any) {
      notify("error", err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleSavePackagingRules = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pkgDraft) return;
    setBusyKey("savePkg");
    try {
      const res = await adminFetch("/api/admin/shipglobal/packaging-rules", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(pkgDraft)
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to save packaging rules.");
      notify("success", "Package dimensions & volumetric weight billing rules saved.");
      await loadOverview();
    } catch (err: any) {
      notify("error", err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleFetchOrderRates = async (orderNumber: string) => {
    setBusyKey(`rates:${orderNumber}`);
    setBookingOrderNum(orderNumber);
    setBookingRates([]);
    setBookingService("");
    try {
      const res = await adminFetch(`/api/admin/shipglobal/orders/${encodeURIComponent(orderNumber)}/rates`);
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Unable to fetch live ShipGlobal rates.");
      setBookingRates(json.services || []);
      if (json.services?.length) setBookingService(json.services[0].service);
    } catch (err: any) {
      notify("error", err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleShipmentAction = async (
    orderNumber: string,
    action: "create" | "retry" | "label" | "downloadLabel" | "track" | "cancel",
    overrideService?: string
  ) => {
    if (action === "cancel" && !window.confirm(`Confirm cancelling ShipGlobal shipment for Order #${orderNumber}? Payment status will NOT be automatically refunded.`)) {
      return;
    }
    setBusyKey(`ship:${orderNumber}:${action}`);
    try {
      if (action === "downloadLabel") {
        const res = await adminFetch(`/api/admin/orders/${encodeURIComponent(orderNumber)}/shipglobal/label/download?refresh=1`);
        const ct = res.headers.get("content-type") || "";
        if (!res.ok) {
          const j = await res.json().catch(() => ({}));
          throw new Error(j.message || "Unable to download shipping label.");
        }
        if (/application\/pdf|octet-stream/i.test(ct)) {
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `label-${orderNumber}.pdf`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
        } else {
          const j = await res.json().catch(() => ({}));
          if (j.labelUrl) window.open(j.labelUrl, "_blank", "noopener,noreferrer");
        }
        notify("success", `Order #${orderNumber}: Shipping label download ready.`);
        await loadShipmentsFiltered();
        return;
      }

      let url = `/api/admin/orders/${encodeURIComponent(orderNumber)}/shipglobal/create-shipment`;
      let method = "POST";
      let body: string | undefined = JSON.stringify(overrideService ? { service: overrideService } : {});
      if (action === "retry") {
        url = `/api/admin/orders/${encodeURIComponent(orderNumber)}/shipglobal/retry-shipment`;
      } else if (action === "label") {
        url = `/api/admin/orders/${encodeURIComponent(orderNumber)}/shipglobal/get-label`;
      } else if (action === "track") {
        url = `/api/admin/orders/${encodeURIComponent(orderNumber)}/shipglobal/track?refresh=1`;
        method = "GET";
        body = undefined;
      } else if (action === "cancel") {
        url = `/api/admin/orders/${encodeURIComponent(orderNumber)}/shipglobal/cancel`;
        body = JSON.stringify({ confirmed: true });
      }
      const res = await adminFetch(url, {
        method,
        headers: body ? { "Content-Type": "application/json" } : {},
        body
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || `ShipGlobal ${action} failed.`);
      if (action === "label" && json.label?.labelUrl) {
        window.open(json.label.labelUrl, "_blank", "noopener,noreferrer");
      }
      setBookingOrderNum(null);
      notify("success", `Order #${orderNumber}: ShipGlobal ${action} succeeded.`);
      await loadShipmentsFiltered();
      await loadOverview();
    } catch (err: any) {
      notify("error", err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleBatchTrackingSync = async () => {
    setBusyKey("batch-tracking");
    try {
      const res = await adminFetch("/api/admin/shipglobal/tracking/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ limit: 25 })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Batch tracking sync failed.");
      notify(
        "success",
        json.skipped
          ? `Tracking sync skipped: ${json.reason}`
          : `Tracking sync complete: checked ${json.checked}, updated ${json.updated}, failed ${json.failed}, skipped terminal ${json.skippedTerminal}.`
      );
      await loadShipmentsFiltered();
      await loadOverview();
    } catch (err: any) {
      notify("error", err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const filteredCountries = useMemo(() => {
    const list: any[] = overview?.countryPricing || [];
    const q = countrySearch.trim().toLowerCase();
    return list.filter((c) => {
      if (countryGroupFilter !== "ALL" && c.pricingGroup !== countryGroupFilter) return false;
      if (countryEnabledFilter === "ENABLED" && !c.enabled) return false;
      if (countryEnabledFilter === "DISABLED" && c.enabled) return false;
      if (q && !`${c.countryName} ${c.countryCode} ${c.adminNotes || ""}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [overview?.countryPricing, countrySearch, countryGroupFilter, countryEnabledFilter]);

  const productCategories = useMemo(() => {
    const set = new Set<string>();
    for (const p of prodAudit.products) {
      if (p.category) set.add(p.category);
    }
    return Array.from(set).sort();
  }, [prodAudit.products]);

  const filteredProducts = useMemo(() => {
    const q = prodSearch.trim().toLowerCase();
    return prodAudit.products.filter((p) => {
      if (prodCategory !== "ALL" && p.category !== prodCategory) return false;
      if (prodGroup === "UNASSIGNED" && p.weightGroup) return false;
      if (prodGroup !== "ALL" && prodGroup !== "UNASSIGNED" && p.weightGroup !== prodGroup) return false;
      if (prodIncompleteOnly && p.isMetadataComplete) return false;
      if (q && !`${p.title} ${p.sku} ${p.productId}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [prodAudit.products, prodSearch, prodCategory, prodGroup, prodIncompleteOnly]);

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return logs.filter((l) => {
      if (logEnvFilter !== "ALL" && l.environment !== logEnvFilter.toLowerCase()) return false;
      if (logOpFilter !== "ALL" && l.operation !== logOpFilter) return false;
      if (q && !`${l.operation} ${l.orderNumber || ""} ${l.errorCode || ""} ${l.errorMessage || ""} ${JSON.stringify(l.requestSummary || {})}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [logs, logEnvFilter, logOpFilter, logSearch]);

  const enabledApisCount = useMemo(() => {
    const sw = overview?.config?.apiSwitches || {};
    return API_LIST.filter((a) => sw[a.key]?.enabled !== false).length;
  }, [overview?.config?.apiSwitches]);

  if (loading && !overview) {
    return (
      <div className="border border-neutral-200 rounded-xl p-10 text-center text-xs text-neutral-600 flex items-center justify-center gap-2 bg-white">
        <Loader2 size={16} className="animate-spin text-[#2D5A4A]" />
        <span>Loading ShipGlobal Control Center...</span>
      </div>
    );
  }

  const activeEnv: "sandbox" | "production" = overview?.config?.activeEnvironment === "production" ? "production" : "sandbox";
  const masterEnabled: boolean = overview?.config?.masterEnabled !== false;
  const envMatrix = overview?.envMatrix || {};
  const apiHealthMatrix = overview?.apiHealthMatrix || {};

  return (
    <div className="space-y-5 text-black">
      {banner && (
        <div
          className={`rounded-xl px-4 py-3 border text-xs flex items-start justify-between gap-3 ${
            banner.type === "error"
              ? "bg-red-50 border-red-300 text-red-900"
              : banner.type === "warn"
              ? "bg-amber-50 border-amber-300 text-amber-950"
              : "bg-[#F3F8EE] border-[#7AA05A] text-[#2D5A4A]"
          }`}
        >
          <div className="flex items-start gap-2 font-semibold">
            {banner.type === "error" ? (
              <XCircle size={15} className="shrink-0 mt-0.5 text-red-600" />
            ) : banner.type === "warn" ? (
              <AlertTriangle size={15} className="shrink-0 mt-0.5 text-amber-600" />
            ) : (
              <CheckCircle2 size={15} className="shrink-0 mt-0.5 text-[#7AA05A]" />
            )}
            <span>{banner.text}</span>
          </div>
          <button type="button" onClick={() => setBanner(null)} className="cursor-pointer" aria-label="Dismiss banner">
            <X size={14} />
          </button>
        </div>
      )}

      {/* A–J Section Navigation Bar */}
      <div className="border border-neutral-200 rounded-xl bg-white p-2 overflow-x-auto">
        <div className="flex items-center gap-1 min-w-max">
          {SECTIONS.map((s) => {
            const active = activeSection === s.key;
            return (
              <button
                key={s.key}
                type="button"
                onClick={() => setActiveSection(s.key)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                  active
                    ? "bg-[#2D5A4A] text-white shadow-2xs"
                    : "text-neutral-700 hover:bg-neutral-100 hover:text-black"
                }`}
              >
                {s.icon}
                <span>
                  {s.code}. {s.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* SECTION A: OVERVIEW DASHBOARD */}
      {activeSection === "A" && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
            <div className="border border-neutral-200 rounded-xl p-3.5 bg-white">
              <div className="text-[10px] font-bold uppercase text-neutral-500">Active Environment</div>
              <div className="text-lg font-black text-[#2D5A4A] uppercase mt-1">{activeEnv}</div>
              <div className="text-[11px] text-neutral-500">Master: {masterEnabled ? "Enabled" : "Disabled"}</div>
            </div>
            <div className="border border-neutral-200 rounded-xl p-3.5 bg-white">
              <div className="text-[10px] font-bold uppercase text-neutral-500">5 API Switches</div>
              <div className="text-lg font-black font-mono text-black mt-1">{enabledApisCount} / 5</div>
              <div className="text-[11px] text-neutral-500">Enabled by Admin</div>
            </div>
            <div className="border border-neutral-200 rounded-xl p-3.5 bg-white">
              <div className="text-[10px] font-bold uppercase text-neutral-500">Configured Countries</div>
              <div className="text-lg font-black font-mono text-black mt-1">
                {(overview?.countryPricing || []).filter((c: any) => c.enabled).length} / {(overview?.countryPricing || []).length}
              </div>
              <div className="text-[11px] text-neutral-500">Active business rates</div>
            </div>
            <div className="border border-neutral-200 rounded-xl p-3.5 bg-white">
              <div className="text-[10px] font-bold uppercase text-neutral-500">Classified Products</div>
              <div className="text-lg font-black font-mono text-black mt-1">
                {(prodAudit.summary?.groupA || 0) + (prodAudit.summary?.groupB || 0) + (prodAudit.summary?.groupC || 0)} / {prodAudit.summary?.totalProducts || 0}
              </div>
              <div className="text-[11px] text-amber-700 font-semibold">
                {prodAudit.summary?.incompleteMetadata || 0} incomplete weight/dims
              </div>
            </div>
            <div className="border border-neutral-200 rounded-xl p-3.5 bg-white">
              <div className="text-[10px] font-bold uppercase text-neutral-500">Total Shipments</div>
              <div className="text-lg font-black font-mono text-black mt-1">{shipmentsData.metrics?.totalShipments || 0}</div>
              <div className="text-[11px] text-neutral-500">
                IN: {shipmentsData.metrics?.domesticShipments || 0} • Int&apos;l: {shipmentsData.metrics?.internationalShipments || 0}
              </div>
            </div>
            <div className="border border-neutral-200 rounded-xl p-3.5 bg-white">
              <div className="text-[10px] font-bold uppercase text-neutral-500">Pending Booking</div>
              <div className="text-lg font-black font-mono text-[#2D5A4A] mt-1">{shipmentsData.metrics?.pendingCreation || 0}</div>
              <div className="text-[11px] text-neutral-500">Booked: {shipmentsData.metrics?.booked || 0}</div>
            </div>
          </div>

          <div className="border border-neutral-200 rounded-xl p-5 bg-white space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 pb-3">
              <div>
                <h3 className="text-sm font-extrabold text-black">Official ShipGlobal Documentation &amp; Policy Findings</h3>
                <p className="text-neutral-600 mt-0.5">
                  Verified {fmtDate(overview?.research?.researchedAt)} from official documentation and live authenticated account probe.
                </p>
              </div>
              <button
                type="button"
                onClick={loadOverview}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 font-bold hover:border-[#2D5A4A] cursor-pointer"
              >
                <RefreshCw size={13} /> Refresh
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="p-3 rounded-lg border border-neutral-200 bg-neutral-50 space-y-1">
                <div className="font-bold text-[#2D5A4A]">Volumetric &amp; Billable Weight Rules</div>
                <p className="text-neutral-700">Formula: <span className="font-mono font-bold">{overview?.research?.policies?.volumetricFormula}</span></p>
                <p className="text-neutral-600">{overview?.research?.policies?.serviceGuideRule}</p>
              </div>
              <div className="p-3 rounded-lg border border-neutral-200 bg-neutral-50 space-y-1">
                <div className="font-bold text-[#2D5A4A]">CSB-IV / CSB-V Export &amp; Tariff Policy</div>
                <p className="text-neutral-700">{overview?.research?.policies?.csbRules}</p>
                <p className="text-neutral-600">{overview?.research?.policies?.tariffPolicy}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              {(overview?.research?.sources || []).map((src: any) => (
                <a
                  key={src.url}
                  href={src.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-neutral-200 bg-white hover:border-[#2D5A4A] text-[11px] font-semibold text-[#2D5A4A]"
                >
                  <span>{src.label}</span>
                  <ExternalLink size={11} />
                </a>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* SECTION B: SANDBOX / PRODUCTION ENVIRONMENT */}
      {activeSection === "B" && (
        <div className="space-y-5 text-xs">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {(["sandbox", "production"] as const).map((envKey) => {
              const info = envMatrix[envKey] || {};
              const healthEnv = apiHealthMatrix.environments?.[envKey] || {};
              const isActive = activeEnv === envKey;
              return (
                <div
                  key={envKey}
                  className={`border rounded-xl p-5 bg-white space-y-4 ${
                    isActive ? "border-[#2D5A4A] ring-2 ring-[#2D5A4A]/15" : "border-neutral-200"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 border-b border-neutral-200 pb-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-extrabold uppercase">{envKey} Environment</h3>
                        {isActive && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-[#2D5A4A] text-white">
                            ACTIVE SERVER ENV
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-[11px] text-neutral-500 mt-0.5">{info.baseUrl}</div>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                        info.configured
                          ? "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]"
                          : "bg-neutral-100 text-neutral-600 border-neutral-300"
                      }`}
                    >
                      {info.configured ? "Credentials Configured" : "Credentials Missing"}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="p-2.5 rounded-lg border border-neutral-200 bg-neutral-50">
                      <span className="text-neutral-500 block">Masked Username</span>
                      <strong className="font-mono text-black">{info.usernameMasked || "Not configured"}</strong>
                    </div>
                    <div className="p-2.5 rounded-lg border border-neutral-200 bg-neutral-50">
                      <span className="text-neutral-500 block">Password / Auth Header</span>
                      <strong className="font-mono text-neutral-700 flex items-center gap-1">
                        <Lock size={11} /> {info.configured ? "•••••••• (Server-side Basic Auth)" : "Not set"}
                      </strong>
                    </div>
                  </div>

                  {Array.isArray(healthEnv.missing) && healthEnv.missing.length > 0 && (
                    <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900">
                      Missing env vars: <span className="font-mono font-bold">{healthEnv.missing.join(", ")}</span>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <div className="font-bold text-neutral-600 uppercase text-[10px]">Per-API Health in {envKey}</div>
                    {API_LIST.map((api) => {
                      const st = healthEnv.apis?.[api.key] || {};
                      return (
                        <div key={api.key} className="flex items-center justify-between border border-neutral-200 rounded-lg px-3 py-1.5">
                          <span className="font-semibold">{api.name}</span>
                          <div className="text-right">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                st.effectivelyAvailable
                                  ? "bg-[#F3F8EE] text-[#2D5A4A]"
                                  : "bg-neutral-100 text-neutral-600"
                              }`}
                            >
                              {st.effectivelyAvailable ? "Ready" : st.blockCode || "Unavailable"}
                            </span>
                            {st.lastSuccessAt && (
                              <span className="block text-[10px] text-neutral-400">OK: {fmtDate(st.lastSuccessAt)}</span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-neutral-200">
                    <button
                      type="button"
                      disabled={isActive || busyKey === `env:${envKey}`}
                      onClick={() => handleSetActiveEnvironment(envKey)}
                      className="px-3.5 py-2 rounded-lg bg-[#2D5A4A] hover:bg-[#1E3F33] text-white font-bold cursor-pointer disabled:opacity-50"
                    >
                      {isActive ? "Currently Active" : `Set ${envKey.toUpperCase()} as Active`}
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === `test:rateCalculator:${envKey}`}
                      onClick={() => handleTestApi("rateCalculator", envKey)}
                      className="px-3 py-2 rounded-lg border border-neutral-300 hover:border-[#2D5A4A] font-bold cursor-pointer disabled:opacity-50"
                    >
                      Test {envKey} Connection
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SECTION C: 5 INDEPENDENT API CONTROLS */}
      {activeSection === "C" && (
        <div className="space-y-4 text-xs">
          <div className="border border-neutral-200 rounded-xl p-4 bg-white flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-extrabold text-black">Global ShipGlobal Master Switch</h3>
              <p className="text-neutral-600">
                Disabling the master switch blocks all 5 ShipGlobal APIs server-side while preserving all individual API states and existing order/shipment/label records.
              </p>
            </div>
            <button
              type="button"
              disabled={busyKey === "master"}
              onClick={() => handleToggleMaster(!masterEnabled)}
              className={`px-4 py-2 rounded-lg font-bold cursor-pointer flex items-center gap-2 ${
                masterEnabled
                  ? "bg-[#2D5A4A] text-white hover:bg-[#1E3F33]"
                  : "bg-red-600 text-white hover:bg-red-700"
              }`}
            >
              <Power size={14} />
              <span>{masterEnabled ? "Master Enabled (Click to Disable)" : "Master Disabled (Click to Enable)"}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3">
            {API_LIST.map((api) => {
              const sw = overview?.config?.apiSwitches?.[api.key] || { enabled: true };
              const sb = apiHealthMatrix.environments?.sandbox?.apis?.[api.key] || {};
              const pr = apiHealthMatrix.environments?.production?.apis?.[api.key] || {};
              const apiLogs = logs.filter((l) => l.operation === api.key).slice(0, 5);
              return (
                <div key={api.key} className="border border-neutral-200 rounded-xl p-4 bg-white space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="text-sm font-extrabold text-black">{api.name}</h4>
                        <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-neutral-100 text-neutral-700">{api.endpoint}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            sw.enabled
                              ? "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]"
                              : "bg-red-50 text-red-700 border-red-300"
                          }`}
                        >
                          {sw.enabled ? "Enabled" : "Disabled"}
                        </span>
                      </div>
                      <p className="text-neutral-600 mt-0.5">{api.note}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={busyKey === `sw:${api.key}`}
                        onClick={() => handleToggleApiSwitch(api.key, !sw.enabled)}
                        className={`px-3 py-1.5 rounded-lg font-bold cursor-pointer border ${
                          sw.enabled
                            ? "border-red-300 text-red-700 hover:bg-red-50"
                            : "border-[#2D5A4A] bg-[#2D5A4A] text-white"
                        }`}
                      >
                        {sw.enabled ? "Disable API" : "Enable API"}
                      </button>
                      <button
                        type="button"
                        disabled={busyKey === `test:${api.key}:sandbox`}
                        onClick={() => handleTestApi(api.key, "sandbox")}
                        className="px-3 py-1.5 rounded-lg border border-neutral-300 hover:border-[#2D5A4A] font-bold cursor-pointer"
                      >
                        Test Sandbox
                      </button>
                      <button
                        type="button"
                        disabled={busyKey === `test:${api.key}:production`}
                        onClick={() => handleTestApi(api.key, "production")}
                        className="px-3 py-1.5 rounded-lg border border-neutral-300 hover:border-[#2D5A4A] font-bold cursor-pointer"
                      >
                        Test Production
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
                    {[
                      { label: "Sandbox", st: sb },
                      { label: "Production", st: pr }
                    ].map(({ label, st }) => (
                      <div key={label} className="p-2.5 rounded-lg border border-neutral-200 bg-neutral-50 space-y-0.5">
                        <div className="flex items-center justify-between font-bold">
                          <span>{label} Status: {st.effectivelyAvailable ? "Ready" : st.blockCode || "Unavailable"}</span>
                          {st.lastHttpStatus && <span className="font-mono">HTTP {st.lastHttpStatus}</span>}
                        </div>
                        <div className="text-neutral-600">
                          Last Success: {fmtDate(st.lastSuccessAt)} • Last Failure: {fmtDate(st.lastFailureAt)}
                        </div>
                        {st.lastError && <div className="text-red-700 font-medium">Last Error: {st.lastError}</div>}
                      </div>
                    ))}
                  </div>

                  {apiLogs.length > 0 && (
                    <div className="border-t border-neutral-200 pt-2">
                      <div className="text-[10px] font-bold uppercase text-neutral-500 mb-1">Recent Request History</div>
                      <div className="space-y-1">
                        {apiLogs.map((l) => (
                          <div key={l.id} className="flex items-center justify-between font-mono text-[11px] text-neutral-700 bg-neutral-50 px-2.5 py-1 rounded">
                            <span>
                              [{l.environment.toUpperCase()}] {l.status} (HTTP {l.httpStatus ?? "—"}) {l.orderNumber ? `• ${l.orderNumber}` : ""}
                            </span>
                            <span className="text-neutral-500">{fmtDate(l.timestamp)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SECTION D: COUNTRY-WISE SHIPPING PRICING + PREVIEW */}
      {activeSection === "D" && (
        <div className="space-y-5 text-xs">
          {/* Reference Notes Banner */}
          <div className="border border-amber-300 bg-amber-50/70 rounded-xl p-4 space-y-2">
            <div className="font-extrabold text-amber-950 flex items-center gap-2">
              <FileText size={15} />
              <span>{overview?.referenceNotes?.noteTitle || "Reference Calculations (Preserved for Comparison Only)"}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {Object.entries(overview?.referenceNotes?.countries || {}).map(([code, ref]: any) => (
                <span key={code} className="px-2.5 py-1 rounded-lg bg-white border border-amber-200 font-mono font-bold text-amber-950">
                  {ref.label} ({code}): ₹{Number(ref.referenceINR).toLocaleString()}
                </span>
              ))}
              <span className="px-2.5 py-1 rounded-lg bg-amber-200/70 font-mono font-black text-amber-950">
                Approx Average: ₹{Number(overview?.referenceNotes?.averageINR || 1623).toLocaleString()}
              </span>
            </div>
          </div>

          {/* Country Pricing Controls + Table */}
          <div className="border border-neutral-200 rounded-xl p-4 bg-white space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 flex-1">
                <div className="relative min-w-[200px] flex-1 max-w-xs">
                  <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                  <input
                    type="text"
                    value={countrySearch}
                    onChange={(e) => setCountrySearch(e.target.value)}
                    placeholder="Search country name or ISO code..."
                    className="w-full pl-8 pr-3 py-2 border border-neutral-300 rounded-lg"
                  />
                </div>
                <select
                  value={countryGroupFilter}
                  onChange={(e) => setCountryGroupFilter(e.target.value)}
                  className="px-3 py-2 border border-neutral-300 rounded-lg bg-white font-semibold"
                >
                  <option value="ALL">All Pricing Groups</option>
                  <option value="HIGH_COST">High Cost (₹2,300/kg)</option>
                  <option value="MEDIUM_COST">Medium Cost (₹1,600/kg)</option>
                  <option value="LOW_COST">Low Cost (₹1,000/kg)</option>
                  <option value="CUSTOM">Custom Group</option>
                </select>
                <select
                  value={countryEnabledFilter}
                  onChange={(e) => setCountryEnabledFilter(e.target.value)}
                  className="px-3 py-2 border border-neutral-300 rounded-lg bg-white font-semibold"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="ENABLED">Enabled</option>
                  <option value="DISABLED">Disabled</option>
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setEditingCountry({
                      countryCode: "",
                      countryName: "",
                      pricingGroup: "MEDIUM_COST",
                      ratePerKgINR: 1600,
                      currency: "INR",
                      effectiveDate: new Date().toISOString().slice(0, 10),
                      enabled: true,
                      minimumChargeINR: 0,
                      additionalHandlingChargeINR: 0,
                      rateSource: "Manual",
                      lastVerifiedDate: new Date().toISOString().slice(0, 10),
                      adminNotes: ""
                    })
                  }
                  className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg bg-[#2D5A4A] text-white font-bold cursor-pointer"
                >
                  <Plus size={14} /> Add / Edit Country
                </button>
                <button
                  type="button"
                  onClick={handleExportCountryCsv}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-neutral-300 font-bold cursor-pointer"
                >
                  <Download size={13} /> Export CSV
                </button>
                <button
                  type="button"
                  onClick={() => setShowCsvImport((v) => !v)}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-neutral-300 font-bold cursor-pointer"
                >
                  <Upload size={13} /> Import CSV
                </button>
              </div>
            </div>

            {showCsvImport && (
              <div className="p-3 rounded-lg border border-neutral-200 bg-neutral-50 space-y-2">
                <div className="font-bold">Paste CSV (headers: countryCode,countryName,pricingGroup,ratePerKgINR,enabled,minimumChargeINR,additionalHandlingChargeINR,rateSource,adminNotes)</div>
                <textarea
                  rows={4}
                  value={csvImportText}
                  onChange={(e) => setCsvImportText(e.target.value)}
                  className="w-full p-2 border border-neutral-300 rounded-lg font-mono text-[11px] bg-white"
                  placeholder="countryCode,countryName,pricingGroup,ratePerKgINR,enabled"
                />
                <div className="flex gap-2">
                  <button type="button" onClick={handleImportCountryCsv} className="px-3 py-1.5 rounded bg-[#2D5A4A] text-white font-bold cursor-pointer">
                    Run CSV Import
                  </button>
                  <button type="button" onClick={() => setShowCsvImport(false)} className="px-3 py-1.5 rounded border border-neutral-300 font-bold cursor-pointer">
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {selectedCountryCodes.length > 0 && (
              <div className="p-3 rounded-lg bg-[#F3F8EE] border border-[#7AA05A] flex flex-wrap items-center gap-2">
                <span className="font-bold text-[#2D5A4A]">{selectedCountryCodes.length} selected:</span>
                <select value={bulkGroup} onChange={(e) => setBulkGroup(e.target.value)} className="px-2 py-1 border border-neutral-300 rounded bg-white">
                  <option value="HIGH_COST">High Cost</option>
                  <option value="MEDIUM_COST">Medium Cost</option>
                  <option value="LOW_COST">Low Cost</option>
                  <option value="CUSTOM">Custom</option>
                </select>
                <input
                  type="number"
                  value={bulkRateINR}
                  onChange={(e) => setBulkRateINR(e.target.value)}
                  placeholder="Optional Rate/kg (INR)"
                  className="w-40 px-2 py-1 border border-neutral-300 rounded bg-white font-mono"
                />
                <button
                  type="button"
                  onClick={() =>
                    handleBulkCountryUpdate({
                      pricingGroup: bulkGroup,
                      ...(bulkRateINR !== "" ? { ratePerKgINR: Number(bulkRateINR) } : {})
                    })
                  }
                  className="px-3 py-1 rounded bg-[#2D5A4A] text-white font-bold cursor-pointer"
                >
                  Apply Bulk Edit
                </button>
                <button
                  type="button"
                  onClick={() => handleBulkCountryUpdate({ enabled: true })}
                  className="px-2.5 py-1 rounded border border-[#2D5A4A] text-[#2D5A4A] bg-white font-bold cursor-pointer"
                >
                  Enable
                </button>
                <button
                  type="button"
                  onClick={() => handleBulkCountryUpdate({ enabled: false })}
                  className="px-2.5 py-1 rounded border border-red-300 text-red-700 bg-white font-bold cursor-pointer"
                >
                  Disable
                </button>
              </div>
            )}

            {editingCountry && (
              <form onSubmit={handleSaveCountry} className="p-4 rounded-xl border border-[#2D5A4A] bg-[#F3F8EE]/40 space-y-3">
                <div className="font-extrabold text-[#2D5A4A]">
                  {editingCountry.countryCode ? `Edit Business Shipping Pricing — ${editingCountry.countryCode}` : "Add Country Shipping Pricing"}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
                  <div>
                    <label className="block font-bold mb-1">ISO Country Code *</label>
                    <input
                      type="text"
                      maxLength={2}
                      required
                      value={editingCountry.countryCode}
                      onChange={(e) => setEditingCountry({ ...editingCountry, countryCode: e.target.value.toUpperCase() })}
                      placeholder="e.g. AU"
                      className="w-full px-2.5 py-1.5 border border-neutral-300 rounded bg-white font-mono uppercase"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">Country Name *</label>
                    <input
                      type="text"
                      required
                      value={editingCountry.countryName}
                      onChange={(e) => setEditingCountry({ ...editingCountry, countryName: e.target.value })}
                      placeholder="e.g. Australia"
                      className="w-full px-2.5 py-1.5 border border-neutral-300 rounded bg-white"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">Pricing Group</label>
                    <select
                      value={editingCountry.pricingGroup}
                      onChange={(e) => {
                        const grp = e.target.value;
                        const suggested = grp === "HIGH_COST" ? 2300 : grp === "MEDIUM_COST" ? 1600 : grp === "LOW_COST" ? 1000 : editingCountry.ratePerKgINR;
                        setEditingCountry({ ...editingCountry, pricingGroup: grp, ratePerKgINR: suggested });
                      }}
                      className="w-full px-2.5 py-1.5 border border-neutral-300 rounded bg-white"
                    >
                      <option value="HIGH_COST">High Cost</option>
                      <option value="MEDIUM_COST">Medium Cost</option>
                      <option value="LOW_COST">Low Cost</option>
                      <option value="CUSTOM">Custom</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-bold mb-1">Business Rate / kg (INR) *</label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      required
                      value={editingCountry.ratePerKgINR}
                      onChange={(e) => setEditingCountry({ ...editingCountry, ratePerKgINR: Number(e.target.value) })}
                      className="w-full px-2.5 py-1.5 border border-neutral-300 rounded bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">Minimum Charge (INR)</label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={editingCountry.minimumChargeINR ?? 0}
                      onChange={(e) => setEditingCountry({ ...editingCountry, minimumChargeINR: Number(e.target.value) })}
                      className="w-full px-2.5 py-1.5 border border-neutral-300 rounded bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">Handling Charge (INR)</label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={editingCountry.additionalHandlingChargeINR ?? 0}
                      onChange={(e) => setEditingCountry({ ...editingCountry, additionalHandlingChargeINR: Number(e.target.value) })}
                      className="w-full px-2.5 py-1.5 border border-neutral-300 rounded bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">Rate Source</label>
                    <select
                      value={editingCountry.rateSource || "Manual"}
                      onChange={(e) => setEditingCountry({ ...editingCountry, rateSource: e.target.value })}
                      className="w-full px-2.5 py-1.5 border border-neutral-300 rounded bg-white"
                    >
                      <option value="Manual">Manual</option>
                      <option value="ShipGlobal API">ShipGlobal API</option>
                      <option value="Verified research">Verified research</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-bold mb-1">Effective Date</label>
                    <input
                      type="date"
                      value={editingCountry.effectiveDate || ""}
                      onChange={(e) => setEditingCountry({ ...editingCountry, effectiveDate: e.target.value })}
                      className="w-full px-2.5 py-1.5 border border-neutral-300 rounded bg-white"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-bold mb-1">Admin Notes</label>
                    <input
                      type="text"
                      value={editingCountry.adminNotes || ""}
                      onChange={(e) => setEditingCountry({ ...editingCountry, adminNotes: e.target.value })}
                      className="w-full px-2.5 py-1.5 border border-neutral-300 rounded bg-white"
                    />
                  </div>
                  <div className="flex items-end pb-1">
                    <label className="inline-flex items-center gap-2 font-bold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editingCountry.enabled !== false}
                        onChange={(e) => setEditingCountry({ ...editingCountry, enabled: e.target.checked })}
                        className="accent-[#2D5A4A]"
                      />
                      <span>Enabled for Checkout</span>
                    </label>
                  </div>
                </div>
                <div className="flex gap-2">
                  <button type="submit" disabled={busyKey === "saveCountry"} className="px-4 py-1.5 rounded-lg bg-[#2D5A4A] text-white font-bold cursor-pointer">
                    Save Country Pricing
                  </button>
                  <button type="button" onClick={() => setEditingCountry(null)} className="px-4 py-1.5 rounded-lg border border-neutral-300 bg-white font-bold cursor-pointer">
                    Cancel
                  </button>
                </div>
              </form>
            )}

            <div className="overflow-x-auto border border-neutral-200 rounded-xl">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-neutral-50 border-b border-neutral-200 text-[10px] uppercase text-neutral-600">
                    <th className="p-2.5">
                      <input
                        type="checkbox"
                        checked={filteredCountries.length > 0 && selectedCountryCodes.length === filteredCountries.length}
                        onChange={(e) =>
                          setSelectedCountryCodes(e.target.checked ? filteredCountries.map((c) => c.countryCode) : [])
                        }
                      />
                    </th>
                    <th className="p-2.5">Country</th>
                    <th className="p-2.5">Group</th>
                    <th className="p-2.5">Rate / kg (INR)</th>
                    <th className="p-2.5">Ref Note</th>
                    <th className="p-2.5">Live API Ref (1 kg)</th>
                    <th className="p-2.5">Source / Verified</th>
                    <th className="p-2.5">Status</th>
                    <th className="p-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {filteredCountries.map((c) => (
                    <tr key={c.countryCode} className="hover:bg-neutral-50">
                      <td className="p-2.5">
                        <input
                          type="checkbox"
                          checked={selectedCountryCodes.includes(c.countryCode)}
                          onChange={(e) =>
                            setSelectedCountryCodes((prev) =>
                              e.target.checked ? [...prev, c.countryCode] : prev.filter((x) => x !== c.countryCode)
                            )
                          }
                        />
                      </td>
                      <td className="p-2.5">
                        <div className="font-bold text-black">{c.countryName}</div>
                        <div className="font-mono text-[11px] text-neutral-500">{c.countryCode} • {c.effectiveDate}</div>
                      </td>
                      <td className="p-2.5 font-semibold">{c.pricingGroup}</td>
                      <td className="p-2.5 font-mono font-black text-[#2D5A4A]">
                        ₹{Number(c.ratePerKgINR).toLocaleString()}
                        {(c.minimumChargeINR > 0 || c.additionalHandlingChargeINR > 0) && (
                          <div className="text-[10px] text-neutral-500 font-normal">
                            Min ₹{c.minimumChargeINR} + Hand ₹{c.additionalHandlingChargeINR}
                          </div>
                        )}
                      </td>
                      <td className="p-2.5 font-mono text-amber-800">
                        {c.referenceNoteINR != null ? `₹${Number(c.referenceNoteINR).toLocaleString()}` : "—"}
                      </td>
                      <td className="p-2.5">
                        {c.lastVerifiedApiQuoteINR != null ? (
                          <div>
                            <span className="font-mono font-bold text-black">₹{Number(c.lastVerifiedApiQuoteINR).toLocaleString()}</span>
                            <div className="text-[10px] text-neutral-500">{c.lastVerifiedApiService || ""}</div>
                          </div>
                        ) : (
                          <span className="text-neutral-400">Unverified</span>
                        )}
                      </td>
                      <td className="p-2.5">
                        <div>{c.rateSource}</div>
                        <div className="text-[10px] text-neutral-500">{c.lastVerifiedDate || "—"}</div>
                      </td>
                      <td className="p-2.5">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            c.enabled ? "bg-[#F3F8EE] text-[#2D5A4A]" : "bg-neutral-200 text-neutral-700"
                          }`}
                        >
                          {c.enabled ? "Enabled" : "Disabled"}
                        </span>
                      </td>
                      <td className="p-2.5 text-right whitespace-nowrap space-x-1.5">
                        <button
                          type="button"
                          disabled={busyKey === `probe:${c.countryCode}`}
                          onClick={() => handleProbeCountryRate(c.countryCode)}
                          className="px-2 py-1 rounded border border-neutral-300 hover:border-[#2D5A4A] font-bold cursor-pointer"
                        >
                          Probe API
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingCountry({ ...c })}
                          className="px-2 py-1 rounded border border-neutral-300 font-bold cursor-pointer"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteCountry(c.countryCode)}
                          className="px-2 py-1 rounded border border-red-200 text-red-700 font-bold cursor-pointer"
                          aria-label={`Delete ${c.countryCode}`}
                        >
                          <Trash2 size={12} className="inline" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {probeResults && (
              <div className="p-3.5 rounded-lg bg-neutral-50 border border-neutral-200 space-y-1.5">
                <div className="font-bold text-[#2D5A4A]">
                  Live ShipGlobal {probeResults.environment} API Quote ({probeResults.countryCode}, Postcode {probeResults.postcode}, {probeResults.packageWeightKg} kg)
                </div>
                <div className="flex flex-wrap gap-2">
                  {(probeResults.services || []).slice(0, 6).map((s: any) => (
                    <span key={s.service} className="px-2.5 py-1 rounded bg-white border border-neutral-200 font-mono text-[11px]">
                      {s.service}: <strong>₹{s.amount}</strong> ({s.estimatedDays || "—"})
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Country Pricing Preview Tool */}
          <div className="border border-neutral-200 rounded-xl p-4 bg-white space-y-3">
            <h3 className="text-sm font-extrabold text-black flex items-center gap-2">
              <Calculator size={15} className="text-[#2D5A4A]" />
              Country Shipping Pricing Preview Calculator
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
              <div>
                <label className="block font-bold mb-1">Country</label>
                <input
                  type="text"
                  maxLength={2}
                  value={previewCountry}
                  onChange={(e) => setPreviewCountry(e.target.value.toUpperCase())}
                  className="w-full px-2.5 py-1.5 border border-neutral-300 rounded font-mono uppercase"
                />
              </div>
              <div className="col-span-2">
                <label className="block font-bold mb-1">Product (Optional)</label>
                <select
                  value={previewProductId}
                  onChange={(e) => setPreviewProductId(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-neutral-300 rounded bg-white"
                >
                  <option value="">Custom Weight / Group</option>
                  {prodAudit.products.map((p) => (
                    <option key={p.productId} value={p.productId}>
                      {p.title} ({p.packedWeightKg ? `${p.packedWeightKg} kg` : "No weight"})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-bold mb-1">Weight (kg)</label>
                <input type="number" step="0.1" value={previewWeightKg} onChange={(e) => setPreviewWeightKg(e.target.value)} className="w-full px-2.5 py-1.5 border border-neutral-300 rounded font-mono" />
              </div>
              <div>
                <label className="block font-bold mb-1">Weight Group</label>
                <select value={previewWeightGroup} onChange={(e) => setPreviewWeightGroup(e.target.value)} className="w-full px-2.5 py-1.5 border border-neutral-300 rounded bg-white">
                  <option value="">Auto</option>
                  <option value="GROUP_A">Group A (≤2kg)</option>
                  <option value="GROUP_B">Group B (2-5kg)</option>
                  <option value="GROUP_C">Group C (&gt;5kg)</option>
                </select>
              </div>
              <div>
                <label className="block font-bold mb-1">Qty</label>
                <input type="number" min={1} value={previewQty} onChange={(e) => setPreviewQty(e.target.value)} className="w-full px-2.5 py-1.5 border border-neutral-300 rounded font-mono" />
              </div>
              <div>
                <label className="block font-bold mb-1">Dims (L×B×H cm)</label>
                <div className="flex gap-1">
                  <input type="number" value={previewLen} onChange={(e) => setPreviewLen(e.target.value)} className="w-1/3 px-1 py-1.5 border border-neutral-300 rounded font-mono text-center" />
                  <input type="number" value={previewBrd} onChange={(e) => setPreviewBrd(e.target.value)} className="w-1/3 px-1 py-1.5 border border-neutral-300 rounded font-mono text-center" />
                  <input type="number" value={previewHgt} onChange={(e) => setPreviewHgt(e.target.value)} className="w-1/3 px-1 py-1.5 border border-neutral-300 rounded font-mono text-center" />
                </div>
              </div>
              <div className="flex items-end gap-1.5">
                <select value={previewCurr} onChange={(e) => setPreviewCurr(e.target.value)} className="px-2 py-1.5 border border-neutral-300 rounded bg-white font-mono">
                  <option value="USD">USD</option>
                  <option value="INR">INR</option>
                  <option value="EUR">EUR</option>
                  <option value="GBP">GBP</option>
                  <option value="CAD">CAD</option>
                  <option value="AED">AED</option>
                </select>
                <button
                  type="button"
                  onClick={handleRunPreview}
                  disabled={busyKey === "preview"}
                  className="px-3 py-1.5 rounded bg-[#2D5A4A] text-white font-bold cursor-pointer whitespace-nowrap"
                >
                  Calculate
                </button>
              </div>
            </div>

            {previewResult && (
              <div className={`p-3.5 rounded-lg border ${previewResult.blocked ? "bg-red-50 border-red-200 text-red-900" : "bg-[#F3F8EE] border-[#7AA05A] text-[#2D5A4A]"}`}>
                {previewResult.blocked ? (
                  <div>
                    <strong>Blocked ({previewResult.errorCode}):</strong> {previewResult.message}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                      <span className="text-[10px] uppercase font-bold block">Destination / Group</span>
                      <strong>{previewResult.countryName} ({previewResult.pricingGroup})</strong>
                    </div>
                    <div>
                      <span className="text-[10px] uppercase font-bold block">Weight Breakdown</span>
                      <strong>
                        Packed {previewResult.metrics?.packedWeightKg} kg • Vol {previewResult.metrics?.volumetricWeightKg} kg → Billable {previewResult.metrics?.billableWeightKg} kg
                      </strong>
                    </div>
                    <div>
                      <span className="text-[10px] uppercase font-bold block">Rule Applied</span>
                      <strong className="font-mono">{previewResult.metrics?.weightRuleApplied}</strong>
                    </div>
                    <div>
                      <span className="text-[10px] uppercase font-bold block">Calculated Shipping</span>
                      <strong className="text-base font-mono">
                        ₹{Number(previewResult.shippingINR || 0).toLocaleString()} INR ({previewResult.displayCurrency} {Number(previewResult.shippingDisplayAmount || 0).toFixed(2)})
                      </strong>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SECTION E: PRODUCT WEIGHT CLASSIFICATION */}
      {activeSection === "E" && (
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="border border-neutral-200 rounded-xl p-3 bg-white">
              <div className="text-[10px] font-bold uppercase text-neutral-500">Group A (≤ 2 kg)</div>
              <div className="text-lg font-black font-mono text-[#2D5A4A]">{prodAudit.summary?.groupA || 0}</div>
            </div>
            <div className="border border-neutral-200 rounded-xl p-3 bg-white">
              <div className="text-[10px] font-bold uppercase text-neutral-500">Group B (&gt; 2 – 5 kg)</div>
              <div className="text-lg font-black font-mono text-[#2D5A4A]">{prodAudit.summary?.groupB || 0}</div>
            </div>
            <div className="border border-neutral-200 rounded-xl p-3 bg-white">
              <div className="text-[10px] font-bold uppercase text-neutral-500">Group C (&gt; 5 kg)</div>
              <div className="text-lg font-black font-mono text-[#2D5A4A]">{prodAudit.summary?.groupC || 0}</div>
            </div>
            <div className="border border-neutral-200 rounded-xl p-3 bg-white">
              <div className="text-[10px] font-bold uppercase text-neutral-500">Unassigned</div>
              <div className="text-lg font-black font-mono text-neutral-700">{prodAudit.summary?.unassigned || 0}</div>
            </div>
            <div className="border border-amber-300 rounded-xl p-3 bg-amber-50">
              <div className="text-[10px] font-bold uppercase text-amber-800">Incomplete Weight/Dims</div>
              <div className="text-lg font-black font-mono text-amber-950">{prodAudit.summary?.incompleteMetadata || 0}</div>
            </div>
          </div>

          <div className="border border-neutral-200 rounded-xl p-4 bg-white space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 flex-1">
                <div className="relative min-w-[200px] flex-1 max-w-xs">
                  <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                  <input
                    type="text"
                    value={prodSearch}
                    onChange={(e) => setProdSearch(e.target.value)}
                    placeholder="Search product name or SKU..."
                    className="w-full pl-8 pr-3 py-2 border border-neutral-300 rounded-lg"
                  />
                </div>
                <select value={prodCategory} onChange={(e) => setProdCategory(e.target.value)} className="px-3 py-2 border border-neutral-300 rounded-lg bg-white">
                  <option value="ALL">All Categories</option>
                  {productCategories.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <select value={prodGroup} onChange={(e) => setProdGroup(e.target.value)} className="px-3 py-2 border border-neutral-300 rounded-lg bg-white font-semibold">
                  <option value="ALL">All Weight Groups</option>
                  <option value="GROUP_A">Group A — Up to 2 kg</option>
                  <option value="GROUP_B">Group B — Above 2 kg to 5 kg</option>
                  <option value="GROUP_C">Group C — Above 5 kg</option>
                  <option value="UNASSIGNED">Unassigned</option>
                </select>
                <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer">
                  <input type="checkbox" checked={prodIncompleteOnly} onChange={(e) => setProdIncompleteOnly(e.target.checked)} className="accent-[#2D5A4A]" />
                  <span>Incomplete Only</span>
                </label>
              </div>
              <a
                href="/api/admin/shipglobal/products/classification/export"
                className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-neutral-300 font-bold"
              >
                <Download size={13} /> Export Classification CSV
              </a>
            </div>

            {/* Assign Products Bulk Controls */}
            <div className="p-3 rounded-xl bg-[#F3F8EE] border border-[#7AA05A] flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-extrabold text-[#2D5A4A]">Assign Products ({selectedProductIds.length} selected):</span>
                <select
                  value={assignTargetGroup}
                  onChange={(e) => setAssignTargetGroup(e.target.value as any)}
                  className="px-3 py-1.5 border border-neutral-300 rounded-lg bg-white font-bold"
                >
                  <option value="GROUP_A">GROUP A — UP TO 2 KG (&gt;0 to ≤2 kg)</option>
                  <option value="GROUP_B">GROUP B — ABOVE 2 KG TO 5 KG (&gt;2 to ≤5 kg)</option>
                  <option value="GROUP_C">GROUP C — ABOVE 5 KG (&gt;5 kg)</option>
                  <option value="UNASSIGNED">Clear Group Assignment</option>
                </select>
                <button
                  type="button"
                  disabled={busyKey === "assignGroup" || selectedProductIds.length === 0}
                  onClick={handleAssignProducts}
                  className="px-4 py-1.5 rounded-lg bg-[#2D5A4A] hover:bg-[#1E3F33] text-white font-bold cursor-pointer disabled:opacity-50"
                >
                  {busyKey === "assignGroup" ? "Assigning..." : "Assign Products"}
                </button>
              </div>
              <Link to="/admin/product-configuration?tab=shipping" className="font-bold text-[#2D5A4A] hover:underline">
                Edit Weights in Product Shipping Config →
              </Link>
            </div>

            {assignFeedback && (assignFeedback.rejected?.length > 0 || assignFeedback.warnings?.length > 0) && (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-950 space-y-1">
                {assignFeedback.rejected?.map((r: any) => (
                  <div key={r.productId}><strong>Rejected ({r.title || r.productId}):</strong> {r.reason}</div>
                ))}
                {assignFeedback.warnings?.map((w: any) => (
                  <div key={w.productId}><strong>Warning ({w.title || w.productId}):</strong> {w.warning}</div>
                ))}
              </div>
            )}

            <div className="overflow-x-auto border border-neutral-200 rounded-xl max-h-[520px] overflow-y-auto">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 bg-neutral-50 border-b border-neutral-200 text-[10px] uppercase text-neutral-600">
                  <tr>
                    <th className="p-2.5">
                      <input
                        type="checkbox"
                        checked={filteredProducts.length > 0 && selectedProductIds.length === filteredProducts.length}
                        onChange={(e) =>
                          setSelectedProductIds(e.target.checked ? filteredProducts.map((p) => p.productId) : [])
                        }
                      />
                    </th>
                    <th className="p-2.5">Product &amp; SKU</th>
                    <th className="p-2.5">Category</th>
                    <th className="p-2.5">Actual / Packed Weight</th>
                    <th className="p-2.5">Dimensions (cm)</th>
                    <th className="p-2.5">Assigned Group</th>
                    <th className="p-2.5">Warnings &amp; Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {filteredProducts.map((p) => (
                    <tr key={p.productId} className={!p.isMetadataComplete ? "bg-amber-50/35" : "hover:bg-neutral-50"}>
                      <td className="p-2.5">
                        <input
                          type="checkbox"
                          checked={selectedProductIds.includes(p.productId)}
                          onChange={(e) =>
                            setSelectedProductIds((prev) =>
                              e.target.checked ? [...prev, p.productId] : prev.filter((id) => id !== p.productId)
                            )
                          }
                        />
                      </td>
                      <td className="p-2.5">
                        <div className="font-bold text-black">{p.title}</div>
                        <div className="font-mono text-[11px] text-neutral-500">{p.sku}</div>
                      </td>
                      <td className="p-2.5">{p.category}</td>
                      <td className="p-2.5 font-mono">
                        {p.hasWeight ? `${p.actualWeightKg} kg / ${p.packedWeightKg} kg` : <span className="text-red-700 font-bold">Missing weight</span>}
                      </td>
                      <td className="p-2.5 font-mono">
                        {p.hasDimensions ? `${p.lengthCm}×${p.breadthCm}×${p.heightCm}` : <span className="text-amber-800">Missing dims</span>}
                      </td>
                      <td className="p-2.5">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${p.weightGroup ? "bg-[#F3F8EE] text-[#2D5A4A]" : "bg-neutral-100 text-neutral-600"}`}>
                          {p.weightGroupLabel}
                        </span>
                      </td>
                      <td className="p-2.5">
                        {p.warnings?.length > 0 ? (
                          <div className="text-[11px] text-amber-900 font-semibold">{p.warnings.join(" • ")}</div>
                        ) : (
                          <span className="text-emerald-700 font-semibold">Complete</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SECTION F: PACKAGE DIMENSIONS & VOLUMETRIC WEIGHT */}
      {activeSection === "F" && pkgDraft && (
        <form onSubmit={handleSavePackagingRules} className="border border-neutral-200 rounded-xl p-5 bg-white space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 pb-3">
            <div>
              <h3 className="text-sm font-extrabold text-black">Package Dimensions &amp; Volumetric Weight Rules</h3>
              <p className="text-neutral-600">
                Reference box: 35 × 30 × 5 cm ÷ 5000 = <strong>1.05 kg</strong>. Up to 5 kg volumetric threshold bills dead weight; above 5 kg bills max(dead, volumetric).
              </p>
            </div>
            <button type="submit" disabled={busyKey === "savePkg"} className="px-4 py-2 rounded-lg bg-[#2D5A4A] text-white font-bold cursor-pointer">
              Save Packaging Rules
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block font-bold mb-1">Default Reference Length (cm)</label>
              <input type="number" step="0.1" value={pkgDraft.defaultLengthCm} onChange={(e) => setPkgDraft({ ...pkgDraft, defaultLengthCm: Number(e.target.value) })} className="w-full px-3 py-2 border border-neutral-300 rounded-lg font-mono" />
            </div>
            <div>
              <label className="block font-bold mb-1">Default Reference Breadth (cm)</label>
              <input type="number" step="0.1" value={pkgDraft.defaultBreadthCm} onChange={(e) => setPkgDraft({ ...pkgDraft, defaultBreadthCm: Number(e.target.value) })} className="w-full px-3 py-2 border border-neutral-300 rounded-lg font-mono" />
            </div>
            <div>
              <label className="block font-bold mb-1">Default Reference Height (cm)</label>
              <input type="number" step="0.1" value={pkgDraft.defaultHeightCm} onChange={(e) => setPkgDraft({ ...pkgDraft, defaultHeightCm: Number(e.target.value) })} className="w-full px-3 py-2 border border-neutral-300 rounded-lg font-mono" />
            </div>
            <div>
              <label className="block font-bold mb-1">Volumetric Divisor</label>
              <input type="number" value={pkgDraft.volumetricDivisor} onChange={(e) => setPkgDraft({ ...pkgDraft, volumetricDivisor: Number(e.target.value) })} className="w-full px-3 py-2 border border-neutral-300 rounded-lg font-mono" />
            </div>
            <div>
              <label className="block font-bold mb-1">Volumetric Threshold (kg)</label>
              <input type="number" step="0.1" value={pkgDraft.volumetricThresholdKg} onChange={(e) => setPkgDraft({ ...pkgDraft, volumetricThresholdKg: Number(e.target.value) })} className="w-full px-3 py-2 border border-neutral-300 rounded-lg font-mono" />
            </div>
            <div>
              <label className="block font-bold mb-1">Chargeable Weight Billing Policy</label>
              <select value={pkgDraft.volumetricRuleMode} onChange={(e) => setPkgDraft({ ...pkgDraft, volumetricRuleMode: e.target.value })} className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white">
                <option value="THRESHOLD_5KG">Dead Weight ≤ 5 kg Vol; Higher Above 5 kg</option>
                <option value="ALWAYS_MAX">Always Higher of Dead or Volumetric</option>
                <option value="DEAD_WEIGHT_ONLY">Dead Weight Only</option>
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">Default Packaging Type</label>
              <input type="text" value={pkgDraft.packagingType} onChange={(e) => setPkgDraft({ ...pkgDraft, packagingType: e.target.value })} className="w-full px-3 py-2 border border-neutral-300 rounded-lg" />
            </div>
            <div>
              <label className="block font-bold mb-1">Unconfigured Country Behavior</label>
              <select value={pkgDraft.fallbackUnconfiguredCountryMode} onChange={(e) => setPkgDraft({ ...pkgDraft, fallbackUnconfiguredCountryMode: e.target.value })} className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white">
                <option value="BLOCK_QUOTE_PENDING">Block &amp; Show Quote Pending (Recommended)</option>
                <option value="ADMIN_FALLBACK">Use Admin-Defined Fallback Rate</option>
              </select>
            </div>
            {pkgDraft.fallbackUnconfiguredCountryMode === "ADMIN_FALLBACK" && (
              <div>
                <label className="block font-bold mb-1">Fallback Rate / kg (INR)</label>
                <input type="number" min={0} value={pkgDraft.fallbackUnconfiguredCountryRateINR} onChange={(e) => setPkgDraft({ ...pkgDraft, fallbackUnconfiguredCountryRateINR: Number(e.target.value) })} className="w-full px-3 py-2 border border-neutral-300 rounded-lg font-mono" />
              </div>
            )}
            <div>
              <label className="block font-bold mb-1">Domestic (India) Rule</label>
              <select value={pkgDraft.domesticRuleMode} onChange={(e) => setPkgDraft({ ...pkgDraft, domesticRuleMode: e.target.value })} className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white">
                <option value="EXISTING_WORKFLOW">Preserve Existing Domestic Workflow</option>
                <option value="USE_IN_COUNTRY_RATE">Use IN Country Pricing Rule</option>
              </select>
            </div>
          </div>
        </form>
      )}

      {/* SECTION G: RATE CALCULATOR LOGS */}
      {activeSection === "G" && (
        <div className="border border-neutral-200 rounded-xl p-4 bg-white space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold text-black">Rate Calculator API Logs</h3>
            <button type="button" onClick={loadOverview} className="px-3 py-1.5 rounded-lg border border-neutral-300 font-bold cursor-pointer">
              Refresh Logs
            </button>
          </div>
          <div className="overflow-x-auto border border-neutral-200 rounded-xl">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-neutral-50 border-b border-neutral-200 text-[10px] uppercase text-neutral-600">
                  <th className="p-2.5">Timestamp</th>
                  <th className="p-2.5">Env</th>
                  <th className="p-2.5">Destination &amp; Weight</th>
                  <th className="p-2.5">Result / Services</th>
                  <th className="p-2.5">Status</th>
                  <th className="p-2.5">Latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {logs.filter((l) => l.operation === "rateCalculator").length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-6 text-center text-neutral-500">No Rate Calculator API calls logged yet.</td>
                  </tr>
                ) : (
                  logs
                    .filter((l) => l.operation === "rateCalculator")
                    .map((l) => (
                      <tr key={l.id}>
                        <td className="p-2.5 whitespace-nowrap">{fmtDate(l.timestamp)}</td>
                        <td className="p-2.5 font-mono uppercase font-bold">{l.environment}</td>
                        <td className="p-2.5 font-mono">
                          {l.requestSummary?.country_iso_code_2} ({l.requestSummary?.postcode}) • {l.requestSummary?.package_weight} kg
                        </td>
                        <td className="p-2.5">
                          {l.responseSummary?.servicesCount != null
                            ? `${l.responseSummary.servicesCount} services (top: ${l.responseSummary.topServices?.[0]?.service || "—"} ₹${l.responseSummary.topServices?.[0]?.amount ?? "—"})`
                            : l.errorMessage || "—"}
                        </td>
                        <td className="p-2.5 font-bold">{l.status} (HTTP {l.httpStatus ?? "—"})</td>
                        <td className="p-2.5 font-mono">{l.latencyMs != null ? `${l.latencyMs} ms` : "—"}</td>
                      </tr>
                    ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SECTION H: ADMIN SHIPPING & LOGISTICS OPERATIONS */}
      {activeSection === "H" && (
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
            {[
              { label: "Total ShipGlobal", val: shipmentsData.metrics?.totalShipments ?? 0 },
              { label: "Domestic (IN)", val: shipmentsData.metrics?.domesticShipments ?? 0 },
              { label: "International", val: shipmentsData.metrics?.internationalShipments ?? 0 },
              { label: "Pending Booking", val: shipmentsData.metrics?.pendingCreation ?? 0 },
              { label: "Booked / In Transit", val: (shipmentsData.metrics?.booked ?? 0) + (shipmentsData.metrics?.inTransit ?? 0) },
              { label: "Delivered / Cancelled", val: `${shipmentsData.metrics?.delivered ?? 0} / ${shipmentsData.metrics?.cancelled ?? 0}` }
            ].map((m) => (
              <div key={m.label} className="border border-neutral-200 rounded-xl p-3 bg-white">
                <div className="text-[10px] font-bold uppercase text-neutral-500">{m.label}</div>
                <div className="text-lg font-black font-mono text-[#2D5A4A]">{m.val}</div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {[
                { key: "ALL", label: "All Shipments" },
                { key: "PENDING_BOOKINGS", label: `Pending Bookings (${shipmentsData.metrics?.pendingBookings ?? shipmentsData.metrics?.pendingCreation ?? 0})` },
                { key: "FAILED_BOOKINGS", label: `Failed Bookings (${shipmentsData.metrics?.failedBookings ?? 0})` },
                { key: "LABELS_PENDING", label: `Labels Pending (${shipmentsData.metrics?.labelsPending ?? 0})` },
                { key: "IN_TRANSIT", label: `In Transit (${shipmentsData.metrics?.inTransit ?? 0})` },
                { key: "DELIVERED", label: `Delivered (${shipmentsData.metrics?.delivered ?? 0})` },
                { key: "EXCEPTIONS", label: `Exceptions (${shipmentsData.metrics?.exceptions ?? 0})` },
                { key: "CANCELLED", label: `Cancelled (${shipmentsData.metrics?.cancelled ?? 0})` }
              ].map((q) => (
                <button
                  key={q.key}
                  type="button"
                  onClick={() => setShipQueue(q.key)}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border cursor-pointer transition-colors ${
                    shipQueue === q.key
                      ? "bg-[#2D5A4A] text-white border-[#2D5A4A]"
                      : "bg-white text-neutral-700 border-neutral-200 hover:border-[#7AA05A]"
                  }`}
                >
                  {q.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={handleBatchTrackingSync}
              disabled={busyKey === "batch-tracking"}
              className="px-3.5 py-1.5 rounded-lg bg-[#7AA05A] hover:bg-[#2D5A4A] text-white font-bold cursor-pointer disabled:opacity-50"
            >
              {busyKey === "batch-tracking" ? "Syncing Active Tracking..." : "Sync Active Tracking"}
            </button>
          </div>

          <div className="border border-neutral-200 rounded-xl p-3.5 bg-white grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-2">
            <input type="text" value={shipSearch} onChange={(e) => setShipSearch(e.target.value)} placeholder="Search order, customer, tracking..." className="col-span-2 px-3 py-1.5 border border-neutral-300 rounded-lg" />
            <select value={shipType} onChange={(e) => setShipType(e.target.value)} className="px-2.5 py-1.5 border border-neutral-300 rounded-lg bg-white">
              <option value="ALL">Domestic &amp; Int&apos;l</option>
              <option value="DOMESTIC">Domestic (India)</option>
              <option value="INTERNATIONAL">International</option>
            </select>
            <select value={shipStatus} onChange={(e) => setShipStatus(e.target.value)} className="px-2.5 py-1.5 border border-neutral-300 rounded-lg bg-white">
              <option value="ALL">All Statuses</option>
              <option value="PENDING">Pending</option>
              <option value="AWAITING_SHIPMENT_CREATION">Awaiting Shipment Creation</option>
              <option value="SHIPMENT_CREATION_FAILED">Shipment Creation Failed</option>
              <option value="BOOKED">Booked</option>
              <option value="LABEL_GENERATED">Label Generated</option>
              <option value="READY_FOR_DISPATCH">Ready for Dispatch</option>
              <option value="PICKED_UP">Picked Up</option>
              <option value="IN_TRANSIT">In Transit</option>
              <option value="CUSTOMS_PROCESSING">Customs Processing</option>
              <option value="OUT_FOR_DELIVERY">Out for Delivery</option>
              <option value="DELIVERED">Delivered</option>
              <option value="DELIVERY_EXCEPTION">Delivery Exception</option>
              <option value="RETURN_TO_SENDER">Return to Sender</option>
              <option value="CANCELLATION_REQUESTED">Cancellation Requested</option>
              <option value="CANCELLED">Cancelled</option>
            </select>
            <select value={shipEnv} onChange={(e) => setShipEnv(e.target.value)} className="px-2.5 py-1.5 border border-neutral-300 rounded-lg bg-white">
              <option value="ALL">All Envs</option>
              <option value="sandbox">Sandbox</option>
              <option value="production">Production</option>
            </select>
            <select value={shipGroup} onChange={(e) => setShipGroup(e.target.value)} className="px-2.5 py-1.5 border border-neutral-300 rounded-lg bg-white">
              <option value="ALL">All Weight Groups</option>
              <option value="GROUP_A">Group A</option>
              <option value="GROUP_B">Group B</option>
              <option value="GROUP_C">Group C</option>
            </select>
            <input type="text" maxLength={2} value={shipCountry === "ALL" ? "" : shipCountry} onChange={(e) => setShipCountry(e.target.value.trim().toUpperCase() || "ALL")} placeholder="Country ISO" className="px-2.5 py-1.5 border border-neutral-300 rounded-lg font-mono uppercase" />
            <div className="flex gap-1">
              <input type="date" value={shipDateFrom} onChange={(e) => setShipDateFrom(e.target.value)} className="w-1/2 px-1.5 py-1.5 border border-neutral-300 rounded-lg" />
              <input type="date" value={shipDateTo} onChange={(e) => setShipDateTo(e.target.value)} className="w-1/2 px-1.5 py-1.5 border border-neutral-300 rounded-lg" />
            </div>
          </div>

          {bookingOrderNum && (
            <div className="border border-[#2D5A4A] bg-[#F3F8EE] rounded-xl p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="font-extrabold text-[#2D5A4A]">Select ShipGlobal Carrier for Order #{bookingOrderNum}</div>
                <button type="button" onClick={() => setBookingOrderNum(null)} className="cursor-pointer"><X size={14} /></button>
              </div>
              {bookingRates.length === 0 ? (
                <div className="text-neutral-600">Fetching live ShipGlobal rates or no services returned (you can enter a service name manually).</div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <select value={bookingService} onChange={(e) => setBookingService(e.target.value)} className="px-3 py-1.5 border border-neutral-300 rounded-lg bg-white font-bold">
                    {bookingRates.map((r) => (
                      <option key={r.service} value={r.service}>
                        {r.service} — ₹{r.amount} INR ({r.estimatedDays || "Standard"})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => handleShipmentAction(bookingOrderNum, "create", bookingService)}
                    className="px-4 py-1.5 rounded-lg bg-[#2D5A4A] text-white font-bold cursor-pointer"
                  >
                    Confirm &amp; Create ShipGlobal Order
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="border border-neutral-200 rounded-xl overflow-x-auto bg-white">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-neutral-50 border-b border-neutral-200 text-[10px] uppercase text-neutral-600">
                  <th className="p-2.5">Order ID</th>
                  <th className="p-2.5">Customer</th>
                  <th className="p-2.5">Destination</th>
                  <th className="p-2.5">Items &amp; Weight</th>
                  <th className="p-2.5">Pricing &amp; Amount</th>
                  <th className="p-2.5">Payment &amp; Shipment</th>
                  <th className="p-2.5">Tracking &amp; Label</th>
                  <th className="p-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {shipmentsData.shipments.map((row) => (
                  <tr key={row.orderNumber} className={row.isTestOrder ? "bg-amber-50/40" : "hover:bg-neutral-50"}>
                    <td className="p-2.5">
                      <div className="font-mono font-bold text-[#2D5A4A]">{row.orderNumber}</div>
                      <div className="text-[10px] text-neutral-500">{fmtDate(row.createdAt)}</div>
                      <div className="flex gap-1 mt-0.5 flex-wrap">
                        <span className="px-1.5 py-0.5 rounded bg-neutral-100 text-[9px] font-bold uppercase">{row.environment}</span>
                        {row.isTestOrder && <span className="px-1.5 py-0.5 rounded bg-amber-200 text-amber-950 text-[9px] font-black">TEST ORDER</span>}
                      </div>
                    </td>
                    <td className="p-2.5">
                      <div className="font-bold">{row.customerName}</div>
                      <div className="text-[11px] text-neutral-500">{row.customerEmail}</div>
                      <div className="text-[11px] text-neutral-500">{row.customerPhone}</div>
                    </td>
                    <td className="p-2.5">
                      <div className="font-semibold">{row.city}, {row.countryCode}</div>
                      <div className="text-[11px] text-neutral-500">{row.shippingType} • {row.postcode}</div>
                    </td>
                    <td className="p-2.5">
                      <div className="max-w-[180px] truncate font-medium" title={row.itemsSummary}>{row.itemsSummary || `${row.totalQuantity} item(s)`}</div>
                      <div className="font-mono text-[11px] text-neutral-600">
                        Act: {row.actualWeightKg} kg • Bill: {row.chargeableWeightKg} kg
                      </div>
                    </td>
                    <td className="p-2.5">
                      <div className="font-mono font-bold text-[#2D5A4A]">₹{Number(row.shippingAmountINR || 0).toLocaleString()}</div>
                      <div className="text-[10px] text-neutral-500">{row.pricingGroup}</div>
                    </td>
                    <td className="p-2.5">
                      <div className="font-semibold">
                        Pay: {row.paymentStatus}
                        {row.refundSeparation?.razorpayRefundStatus && row.refundSeparation.razorpayRefundStatus !== "NOT_APPLICABLE"
                          ? ` • RZP Refund: ${row.refundSeparation.razorpayRefundStatus}`
                          : ""}
                        {row.refundSeparation?.paypalRefundStatus && row.refundSeparation.paypalRefundStatus !== "NOT_APPLICABLE"
                          ? ` • PP Refund: ${row.refundSeparation.paypalRefundStatus}`
                          : ""}
                      </div>
                      <div className="font-mono text-[10px] text-[#2D5A4A]">
                        {row.shipmentStatusLabel || row.shipmentStatus}
                        {row.rawProviderStatus ? ` (${row.rawProviderStatus})` : ""}
                      </div>
                      {row.refundSeparation?.shipmentCancellationStatus && row.refundSeparation.shipmentCancellationStatus !== "NOT_CANCELLED" && (
                        <div className="text-[10px] text-amber-800 font-semibold">
                          Ship Cancel: {row.refundSeparation.shipmentCancellationStatus}
                        </div>
                      )}
                      {row.creationUncertain && (
                        <div className="text-[10px] text-amber-700 font-bold">Uncertain timeout — check before retry</div>
                      )}
                      {row.lastError && <div className="text-[10px] text-red-700 max-w-[180px] truncate" title={row.lastError}>{row.lastError}</div>}
                    </td>
                    <td className="p-2.5 font-mono text-[11px]">
                      <div>{row.service}</div>
                      <div className="font-bold">{row.trackingNumber || "—"}</div>
                      <div className="text-[10px] text-neutral-500">
                        Label: {row.labelStatus || (row.labelAvailable ? "GENERATED" : "PENDING")}
                      </div>
                    </td>
                    <td className="p-2.5 text-right whitespace-nowrap space-y-1">
                      <div className="flex justify-end gap-1 flex-wrap">
                        {!row.trackingNumber && (
                          <>
                            <button type="button" onClick={() => handleFetchOrderRates(row.orderNumber)} className="px-2 py-1 rounded border border-[#2D5A4A] text-[#2D5A4A] font-bold cursor-pointer">
                              Select Carrier
                            </button>
                            <button
                              type="button"
                              onClick={() => handleShipmentAction(row.orderNumber, row.shipmentStatus === "SHIPMENT_CREATION_FAILED" ? "retry" : "create")}
                              className="px-2 py-1 rounded bg-[#2D5A4A] text-white font-bold cursor-pointer"
                            >
                              {row.shipmentStatus === "SHIPMENT_CREATION_FAILED" ? "Retry Booking" : "Add Order"}
                            </button>
                          </>
                        )}
                        {row.trackingNumber && (
                          <>
                            <button type="button" onClick={() => handleShipmentAction(row.orderNumber, "label")} className="px-2 py-1 rounded border border-[#2D5A4A] text-[#2D5A4A] font-bold cursor-pointer">
                              {row.labelAvailable ? "Open Label" : "Get Label"}
                            </button>
                            <button type="button" onClick={() => handleShipmentAction(row.orderNumber, "downloadLabel")} className="px-2 py-1 rounded border border-neutral-300 font-bold cursor-pointer">
                              Download
                            </button>
                            <button type="button" onClick={() => handleShipmentAction(row.orderNumber, "track")} className="px-2 py-1 rounded border border-neutral-300 font-bold cursor-pointer">
                              Track
                            </button>
                            {row.shipmentStatus !== "CANCELLED" && (
                              <button type="button" onClick={() => handleShipmentAction(row.orderNumber, "cancel")} className="px-2 py-1 rounded border border-red-300 text-red-700 font-bold cursor-pointer">
                                Cancel
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SECTION I: ERROR LOGS & DIAGNOSTICS */}
      {activeSection === "I" && (
        <div className="border border-neutral-200 rounded-xl p-5 bg-white space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold text-black flex items-center gap-2">
              <Terminal size={15} className="text-[#2D5A4A]" />
              ShipGlobal Error Logs &amp; API Diagnostics (Secrets Redacted)
            </h3>
            <div className="flex gap-2">
              <select value={logEnvFilter} onChange={(e) => setLogEnvFilter(e.target.value)} className="px-2.5 py-1.5 border border-neutral-300 rounded-lg bg-white">
                <option value="ALL">All Environments</option>
                <option value="sandbox">Sandbox</option>
                <option value="production">Production</option>
              </select>
              <select value={logOpFilter} onChange={(e) => setLogOpFilter(e.target.value)} className="px-2.5 py-1.5 border border-neutral-300 rounded-lg bg-white">
                <option value="ALL">All Operations</option>
                {API_LIST.map((a) => (
                  <option key={a.key} value={a.key}>{a.name}</option>
                ))}
              </select>
              <input type="text" value={logSearch} onChange={(e) => setLogSearch(e.target.value)} placeholder="Filter logs..." className="px-2.5 py-1.5 border border-neutral-300 rounded-lg" />
            </div>
          </div>

          <div className="bg-neutral-950 text-neutral-200 rounded-xl p-4 font-mono text-xs space-y-2.5 max-h-96 overflow-y-auto">
            {filteredLogs.filter((l) => l.status !== "SUCCESS").length === 0 && providerIncidents.length === 0 ? (
              <div className="text-emerald-400">[OK] No ShipGlobal failed or blocked operations logged.</div>
            ) : (
              <>
                {filteredLogs
                  .filter((l) => l.status !== "SUCCESS")
                  .map((l) => (
                    <div key={l.id} className="border-b border-neutral-800 pb-2">
                      <div className="text-red-400 font-bold">
                        [{fmtDate(l.timestamp)}] [{l.environment.toUpperCase()}] {l.operation} • {l.status} (HTTP {l.httpStatus ?? "—"}) {l.errorCode || ""}
                      </div>
                      <div className="text-red-300">{l.errorMessage}</div>
                    </div>
                  ))}
                {providerIncidents.map((inc) => (
                  <div key={inc.incidentId} className="border-b border-neutral-800 pb-2">
                    <div className="text-amber-400 font-bold">
                      [{fmtDate(inc.latestOccurrenceAt)}] INCIDENT {inc.errorCode}: {inc.message}
                    </div>
                  </div>
                ))}
              </>
            )}
          </div>
        </div>
      )}

      {/* SECTION J: TEST CONNECTION AND API HEALTH */}
      {activeSection === "J" && (
        <div className="border border-neutral-200 rounded-xl p-5 bg-white space-y-4 text-xs">
          <div>
            <h3 className="text-sm font-extrabold text-black">Non-Destructive API Health &amp; Connection Tester</h3>
            <p className="text-neutral-600">
              Production destructive operations (Add Order, Cancel) are never synthesized automatically. Use Rate Calculator or an authorized Tracking number for Production read-only probes, and Sandbox for full lifecycle testing.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="block font-bold mb-1">Country ISO-2</label>
              <input type="text" maxLength={2} value={testCountryInput} onChange={(e) => setTestCountryInput(e.target.value.toUpperCase())} className="w-full px-3 py-1.5 border border-neutral-300 rounded-lg font-mono uppercase" />
            </div>
            <div>
              <label className="block font-bold mb-1">Postcode</label>
              <input type="text" value={testPostcodeInput} onChange={(e) => setTestPostcodeInput(e.target.value)} className="w-full px-3 py-1.5 border border-neutral-300 rounded-lg font-mono" />
            </div>
            <div>
              <label className="block font-bold mb-1">Weight (kg)</label>
              <input type="number" step="0.1" value={testWeightInput} onChange={(e) => setTestWeightInput(e.target.value)} className="w-full px-3 py-1.5 border border-neutral-300 rounded-lg font-mono" />
            </div>
            <div>
              <label className="block font-bold mb-1">Tracking # (for Tracking / Label test)</label>
              <input type="text" value={testTrackingInput} onChange={(e) => setTestTrackingInput(e.target.value)} placeholder="Authorized tracking #" className="w-full px-3 py-1.5 border border-neutral-300 rounded-lg font-mono" />
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => handleTestApi("rateCalculator", "sandbox")} className="px-3.5 py-2 rounded-lg border border-neutral-300 font-bold cursor-pointer">
              Test Rate Calculator (Sandbox)
            </button>
            <button type="button" onClick={() => handleTestApi("rateCalculator", "production")} className="px-3.5 py-2 rounded-lg bg-[#2D5A4A] text-white font-bold cursor-pointer">
              Test Rate Calculator (Production Read-Only)
            </button>
            <button type="button" onClick={() => handleTestApi("tracking", "sandbox")} className="px-3.5 py-2 rounded-lg border border-neutral-300 font-bold cursor-pointer">
              Test Tracking (Sandbox)
            </button>
            <button type="button" onClick={() => handleTestApi("tracking", "production")} className="px-3.5 py-2 rounded-lg border border-neutral-300 font-bold cursor-pointer">
              Test Tracking (Production Read-Only)
            </button>
          </div>

          {apiTestResult && (
            <pre className="bg-neutral-950 text-emerald-300 rounded-xl p-4 font-mono text-[11px] overflow-x-auto max-h-80">
              {JSON.stringify(apiTestResult, null, 2)}
            </pre>
          )}
        </div>
      )}
    </div>
  );
};
