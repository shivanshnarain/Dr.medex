import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ArrowRight, Globe, Image as ImageIcon, Package, Save, ShieldCheck, Truck, Upload, Trash2 } from "lucide-react";
import { CategoryWithCounts, GlobalProductConfig, ProductSelectorBox } from "./configTypes";
import { Product } from "../../../types";

interface WarrantyProps {
  products: Product[];
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onNotify: (type: "success" | "error", text: string) => void;
  onRefresh: () => Promise<void>;
}

export const TabWarrantyAfterSales: React.FC<WarrantyProps> = ({ products, adminFetch, onNotify, onRefresh }) => {
  const [productId, setProductId] = useState<string>(() => products[0]?.id || "");
  const [duration, setDuration] = useState(24);
  const [unit, setUnit] = useState<"Months" | "Years">("Months");
  const [coverage, setCoverage] = useState("");
  const [exclusions, setExclusions] = useState("");
  const [installationIncluded, setInstallationIncluded] = useState(false);
  const [installationCharges, setInstallationCharges] = useState("");
  const [trainingAvailability, setTrainingAvailability] = useState("");
  const [technicalSupport, setTechnicalSupport] = useState("");
  const [maintenanceAvailability, setMaintenanceAvailability] = useState("");
  const [serviceContact, setServiceContact] = useState("support@drmedex.com · +91 98110 49200");
  const [serviceTerms, setServiceTerms] = useState("");
  const [published, setPublished] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const p: any = products.find((x) => x.id === productId);
    if (!p) return;
    const wc = p.warrantyConfig || {};
    setDuration(wc.duration ?? 24);
    setUnit(wc.unit === "Years" ? "Years" : "Months");
    setCoverage(wc.coverage ?? p.warranty ?? "");
    setExclusions(wc.exclusions || "");
    setInstallationIncluded(Boolean(wc.installationIncluded));
    setInstallationCharges(wc.installationCharges || "");
    setTrainingAvailability(wc.trainingAvailability || "");
    setTechnicalSupport(wc.technicalSupport || "");
    setMaintenanceAvailability(wc.maintenanceAvailability || "");
    setServiceContact(wc.serviceContact || "support@drmedex.com · +91 98110 49200");
    setServiceTerms(wc.serviceTerms || "");
    setPublished(wc.published !== false);
  }, [productId, products]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!productId) return;
    setBusy(true);
    try {
      const res = await adminFetch(`/api/admin/product-config/products/${encodeURIComponent(productId)}/warranty`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          duration,
          unit,
          coverage,
          exclusions,
          installationIncluded,
          installationCharges,
          trainingAvailability,
          technicalSupport,
          maintenanceAvailability,
          serviceContact,
          serviceTerms,
          published
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Warranty update failed.");
      onNotify("success", "Product-specific warranty & after-sales terms saved to MongoDB.");
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Failed saving warranty.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="border border-neutral-200 rounded-xl p-5 bg-white space-y-5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 pb-3">
        <div>
          <h3 className="text-sm font-extrabold text-black flex items-center gap-2">
            <ShieldCheck size={16} className="text-[#2D5A4A]" /> Per-Product Warranty &amp; After-Sales Configuration
          </h3>
          <p className="text-neutral-600 mt-0.5">Configure medical device warranties individually; only published terms display on the storefront.</p>
        </div>
        <button type="submit" disabled={busy || !productId} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2D5A4A] text-white font-bold cursor-pointer disabled:opacity-50">
          <Save size={13} /> Save Warranty
        </button>
      </div>

      <ProductSelectorBox products={products} selectedProductId={productId} onSelect={setProductId} />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div>
          <label className="block font-bold mb-1">Warranty Duration</label>
          <input type="number" min={0} value={duration} onChange={(e) => setDuration(Math.max(0, Number(e.target.value) || 0))} className="w-full px-3 py-2 border border-neutral-300 rounded-lg font-mono" />
        </div>
        <div>
          <label className="block font-bold mb-1">Warranty Unit</label>
          <select value={unit} onChange={(e) => setUnit(e.target.value as any)} className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white">
            <option value="Months">Months</option>
            <option value="Years">Years</option>
          </select>
        </div>
        <div className="flex flex-col justify-end gap-2">
          <label className="inline-flex items-center gap-2 font-bold cursor-pointer">
            <input type="checkbox" checked={installationIncluded} onChange={(e) => setInstallationIncluded(e.target.checked)} className="accent-[#2D5A4A]" />
            <span>Installation Included</span>
          </label>
          <label className="inline-flex items-center gap-2 font-bold cursor-pointer">
            <input type="checkbox" checked={published} onChange={(e) => setPublished(e.target.checked)} className="accent-[#2D5A4A]" />
            <span>Publish Warranty on Storefront</span>
          </label>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="block font-bold mb-1">Warranty Coverage</label>
          <textarea rows={2} value={coverage} onChange={(e) => setCoverage(e.target.value)} placeholder="e.g. Main generator board, RF module, and power stage defects" className="w-full px-3 py-2 border border-neutral-300 rounded-lg" />
        </div>
        <div>
          <label className="block font-bold mb-1">Warranty Exclusions</label>
          <textarea rows={2} value={exclusions} onChange={(e) => setExclusions(e.target.value)} placeholder="e.g. Consumable electrodes, physical impact, unauthorized repair" className="w-full px-3 py-2 border border-neutral-300 rounded-lg" />
        </div>
        <div>
          <label className="block font-bold mb-1">Installation Charges (If Applicable)</label>
          <input type="text" value={installationCharges} onChange={(e) => setInstallationCharges(e.target.value)} placeholder="e.g. On-site ceiling rigging extra outside metro areas" className="w-full px-3 py-2 border border-neutral-300 rounded-lg" />
        </div>
        <div>
          <label className="block font-bold mb-1">Training Availability</label>
          <input type="text" value={trainingAvailability} onChange={(e) => setTrainingAvailability(e.target.value)} placeholder="e.g. Clinical staff video & manual onboarding included" className="w-full px-3 py-2 border border-neutral-300 rounded-lg" />
        </div>
        <div>
          <label className="block font-bold mb-1">Technical Support Availability</label>
          <input type="text" value={technicalSupport} onChange={(e) => setTechnicalSupport(e.target.value)} placeholder="e.g. Remote biomedical engineering desk Mon–Sat" className="w-full px-3 py-2 border border-neutral-300 rounded-lg" />
        </div>
        <div>
          <label className="block font-bold mb-1">Maintenance / AMC Availability</label>
          <input type="text" value={maintenanceAvailability} onChange={(e) => setMaintenanceAvailability(e.target.value)} placeholder="e.g. Annual calibration & preventive maintenance optional" className="w-full px-3 py-2 border border-neutral-300 rounded-lg" />
        </div>
        <div>
          <label className="block font-bold mb-1">Service Contact Information</label>
          <input type="text" value={serviceContact} onChange={(e) => setServiceContact(e.target.value)} className="w-full px-3 py-2 border border-neutral-300 rounded-lg" />
        </div>
        <div>
          <label className="block font-bold mb-1">Service Terms</label>
          <input type="text" value={serviceTerms} onChange={(e) => setServiceTerms(e.target.value)} placeholder="e.g. Return-to-depot / Authorized service center repair" className="w-full px-3 py-2 border border-neutral-300 rounded-lg" />
        </div>
      </div>
    </form>
  );
};

export const TabShippingPackaging: React.FC<WarrantyProps> = ({ products, adminFetch, onNotify, onRefresh }) => {
  const [productId, setProductId] = useState<string>(() => products[0]?.id || "");
  const [actualWeight, setActualWeight] = useState(5);
  const [packedWeight, setPackedWeight] = useState(6.5);
  const [length, setLength] = useState(45);
  const [width, setWidth] = useState(35);
  const [height, setHeight] = useState(25);
  const [weightUnit, setWeightUnit] = useState("kg");
  const [dimensionUnit, setDimensionUnit] = useState("cm");
  const [packagingType, setPackagingType] = useState("Shockproof Foam & Double-Wall Medical Carton");
  const [fragileHandling, setFragileHandling] = useState(true);
  const [specialHandlingInstructions, setSpecialHandlingInstructions] = useState("");
  const [dispatchLeadTime, setDispatchLeadTime] = useState("2–4 business days");
  const [madeToOrderLeadTime, setMadeToOrderLeadTime] = useState("10–14 business days");
  const [countryRestrictions, setCountryRestrictions] = useState("");
  const [shippingAvailable, setShippingAvailable] = useState(true);
  const [exportDocsRequired, setExportDocsRequired] = useState("Commercial Invoice, Packing List, HS Code Declaration");
  const [volumetricDivisor, setVolumetricDivisor] = useState(5000);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const p: any = products.find((x) => x.id === productId);
    if (!p) return;
    const sc = p.shippingConfig || {};
    setActualWeight(sc.actualWeight ?? 5);
    setPackedWeight(sc.packedWeight ?? 6.5);
    setLength(sc.length ?? 45);
    setWidth(sc.width ?? 35);
    setHeight(sc.height ?? 25);
    setWeightUnit(sc.weightUnit || "kg");
    setDimensionUnit(sc.dimensionUnit || "cm");
    setPackagingType(sc.packagingType || "Shockproof Foam & Double-Wall Medical Carton");
    setFragileHandling(sc.fragileHandling !== undefined ? Boolean(sc.fragileHandling) : true);
    setSpecialHandlingInstructions(sc.specialHandlingInstructions || "");
    setDispatchLeadTime(sc.dispatchLeadTime || "2–4 business days");
    setMadeToOrderLeadTime(sc.madeToOrderLeadTime || "10–14 business days");
    setCountryRestrictions(sc.countryRestrictions || "");
    setShippingAvailable(sc.shippingAvailable !== false);
    setExportDocsRequired(sc.exportDocsRequired || "Commercial Invoice, Packing List, HS Code Declaration");
    setVolumetricDivisor(sc.volumetricDivisor || 5000);
  }, [productId, products]);

  const lCm = dimensionUnit === "in" ? length * 2.54 : length;
  const wCm = dimensionUnit === "in" ? width * 2.54 : width;
  const hCm = dimensionUnit === "in" ? height * 2.54 : height;
  const volumetricWeight = volumetricDivisor > 0 ? Number(((lCm * wCm * hCm) / volumetricDivisor).toFixed(2)) : 0;
  const chargeableWeight = Number(Math.max(packedWeight, volumetricWeight).toFixed(2));

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!productId) return;
    setBusy(true);
    try {
      const res = await adminFetch(`/api/admin/product-config/products/${encodeURIComponent(productId)}/shipping`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actualWeight,
          packedWeight,
          length,
          width,
          height,
          weightUnit,
          dimensionUnit,
          packagingType,
          fragileHandling,
          specialHandlingInstructions,
          dispatchLeadTime,
          madeToOrderLeadTime,
          countryRestrictions,
          shippingAvailable,
          exportDocsRequired,
          volumetricDivisor
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Shipping config update failed.");
      onNotify("success", `Saved shipping & packaging specs (Chargeable weight: ${json.shippingConfig?.chargeableWeight} kg).`);
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Save failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="border border-neutral-200 rounded-xl p-5 bg-white space-y-5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 pb-3">
        <div>
          <h3 className="text-sm font-extrabold text-black flex items-center gap-2">
            <Truck size={16} className="text-[#2D5A4A]" /> Shipping &amp; Medical Equipment Packaging
          </h3>
          <p className="text-neutral-600 mt-0.5">
            Configures crate dimensions, handling, lead times, and carrier-specific volumetric divisor without altering live ShipGlobal/DHL credentials.
          </p>
        </div>
        <button type="submit" disabled={busy || !productId} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2D5A4A] text-white font-bold cursor-pointer disabled:opacity-50">
          <Save size={13} /> Save Packaging Config
        </button>
      </div>

      <ProductSelectorBox products={products} selectedProductId={productId} onSelect={setProductId} />

      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
        <div>
          <label className="block font-bold mb-1">Actual Weight</label>
          <input type="number" step="0.01" min={0} value={actualWeight} onChange={(e) => setActualWeight(Number(e.target.value) || 0)} className="w-full px-3 py-2 border border-neutral-300 rounded-lg font-mono" />
        </div>
        <div>
          <label className="block font-bold mb-1">Packed Weight</label>
          <input type="number" step="0.01" min={0} value={packedWeight} onChange={(e) => setPackedWeight(Number(e.target.value) || 0)} className="w-full px-3 py-2 border border-neutral-300 rounded-lg font-mono" />
        </div>
        <div>
          <label className="block font-bold mb-1">Length</label>
          <input type="number" step="0.1" min={0} value={length} onChange={(e) => setLength(Number(e.target.value) || 0)} className="w-full px-3 py-2 border border-neutral-300 rounded-lg font-mono" />
        </div>
        <div>
          <label className="block font-bold mb-1">Width</label>
          <input type="number" step="0.1" min={0} value={width} onChange={(e) => setWidth(Number(e.target.value) || 0)} className="w-full px-3 py-2 border border-neutral-300 rounded-lg font-mono" />
        </div>
        <div>
          <label className="block font-bold mb-1">Height</label>
          <input type="number" step="0.1" min={0} value={height} onChange={(e) => setHeight(Number(e.target.value) || 0)} className="w-full px-3 py-2 border border-neutral-300 rounded-lg font-mono" />
        </div>
        <div>
          <label className="block font-bold mb-1">Carrier Divisor</label>
          <input type="number" min={100} value={volumetricDivisor} onChange={(e) => setVolumetricDivisor(Math.max(100, Number(e.target.value) || 5000))} className="w-full px-3 py-2 border border-neutral-300 rounded-lg font-mono" />
        </div>
      </div>

      <div className="p-3.5 rounded-xl bg-[#F3F8EE] border border-[#7AA05A]/40 flex flex-wrap gap-6 items-center">
        <div>
          <span className="text-neutral-600">Volumetric Weight (Divisor {volumetricDivisor}): </span>
          <strong className="font-mono text-[#2D5A4A]">{volumetricWeight} kg</strong>
        </div>
        <div>
          <span className="text-neutral-600">Chargeable Shipping Weight: </span>
          <strong className="font-mono text-black">{chargeableWeight} kg</strong>
        </div>
        <div className="flex gap-3">
          <select value={weightUnit} onChange={(e) => setWeightUnit(e.target.value)} className="px-2 py-1 border border-neutral-300 rounded bg-white">
            <option value="kg">kg</option>
            <option value="g">g</option>
            <option value="lb">lb</option>
          </select>
          <select value={dimensionUnit} onChange={(e) => setDimensionUnit(e.target.value)} className="px-2 py-1 border border-neutral-300 rounded bg-white">
            <option value="cm">cm</option>
            <option value="in">in</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="block font-bold mb-1">Packaging Type</label>
          <select value={packagingType} onChange={(e) => setPackagingType(e.target.value)} className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white">
            <option value="Shockproof Foam & Double-Wall Medical Carton">Shockproof Foam &amp; Double-Wall Medical Carton</option>
            <option value="ISPM-15 Export Wooden Crate">ISPM-15 Export Wooden Crate</option>
            <option value="Palletized Hospital Freight">Palletized Hospital Freight</option>
            <option value="Instrument Flight Case">Instrument Flight Case</option>
          </select>
        </div>
        <div>
          <label className="block font-bold mb-1">Special Handling Instructions</label>
          <input type="text" value={specialHandlingInstructions} onChange={(e) => setSpecialHandlingInstructions(e.target.value)} placeholder="e.g. Keep upright, Optical glass module inside" className="w-full px-3 py-2 border border-neutral-300 rounded-lg" />
        </div>
        <div>
          <label className="block font-bold mb-1">Dispatch Lead Time (In Stock)</label>
          <input type="text" value={dispatchLeadTime} onChange={(e) => setDispatchLeadTime(e.target.value)} className="w-full px-3 py-2 border border-neutral-300 rounded-lg" />
        </div>
        <div>
          <label className="block font-bold mb-1">Made-to-Order Lead Time</label>
          <input type="text" value={madeToOrderLeadTime} onChange={(e) => setMadeToOrderLeadTime(e.target.value)} className="w-full px-3 py-2 border border-neutral-300 rounded-lg" />
        </div>
        <div>
          <label className="block font-bold mb-1">Country Restrictions (Optional ISO list)</label>
          <input type="text" value={countryRestrictions} onChange={(e) => setCountryRestrictions(e.target.value)} placeholder="Leave empty if eligible worldwide" className="w-full px-3 py-2 border border-neutral-300 rounded-lg" />
        </div>
        <div>
          <label className="block font-bold mb-1">Export Documentation Requirements</label>
          <input type="text" value={exportDocsRequired} onChange={(e) => setExportDocsRequired(e.target.value)} className="w-full px-3 py-2 border border-neutral-300 rounded-lg" />
        </div>
      </div>

      <div className="flex flex-wrap gap-6">
        <label className="inline-flex items-center gap-2 font-bold cursor-pointer">
          <input type="checkbox" checked={fragileHandling} onChange={(e) => setFragileHandling(e.target.checked)} className="accent-[#2D5A4A]" />
          <span>Fragile Medical Optics / Electronics Handling Required</span>
        </label>
        <label className="inline-flex items-center gap-2 font-bold cursor-pointer">
          <input type="checkbox" checked={shippingAvailable} onChange={(e) => setShippingAvailable(e.target.checked)} className="accent-[#2D5A4A]" />
          <span>International Courier &amp; Freight Dispatch Enabled</span>
        </label>
      </div>
    </form>
  );
};

export const TabProductMediaConfig: React.FC<WarrantyProps> = ({ products, adminFetch, onNotify, onRefresh }) => {
  const [productId, setProductId] = useState<string>(() => products[0]?.id || "");
  const [videoInput, setVideoInput] = useState("");
  const [diagramInput, setDiagramInput] = useState("");
  const [busy, setBusy] = useState(false);

  const selectedProd: any = products.find((p) => p.id === productId) || null;
  const prodImages: string[] = selectedProd
    ? Array.from(new Set([...(selectedProd.primaryImage ? [selectedProd.primaryImage] : []), ...(Array.isArray(selectedProd.images) ? selectedProd.images : [])].filter(Boolean)))
    : [];

  useEffect(() => {
    if (!selectedProd) return;
    setVideoInput((selectedProd.mediaConfig?.videoUrls || []).join("\n"));
    setDiagramInput((selectedProd.mediaConfig?.technicalDiagramUrls || []).join("\n"));
  }, [selectedProd]);

  const handleReorderImage = async (idx: number, dir: -1 | 1) => {
    if (!selectedProd) return;
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= prodImages.length) return;
    const reordered = [...prodImages];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(nextIdx, 0, moved);
    setBusy(true);
    try {
      const res = await adminFetch(`/api/admin/product-config/products/${encodeURIComponent(selectedProd.id)}/media`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderedImageUrls: reordered,
          videoUrls: videoInput.split("\n").map((s) => s.trim()).filter(Boolean),
          technicalDiagramUrls: diagramInput.split("\n").map((s) => s.trim()).filter(Boolean)
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Reorder failed.");
      onNotify("success", "Updated primary & gallery image order safely in MongoDB.");
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Media update failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleDirectUpload = async (files: FileList | null) => {
    if (!files || !selectedProd || files.length === 0) return;
    setBusy(true);
    try {
      const items = await Promise.all(
        Array.from(files).slice(0, 5).map(
          (f) =>
            new Promise<any>((resolve, reject) => {
              const r = new FileReader();
              r.onload = () => resolve({ filename: f.name, mimeType: f.type, imageBase64: String(r.result || "") });
              r.onerror = () => reject(new Error(`Unable to read ${f.name}`));
              r.readAsDataURL(f);
            })
        )
      );
      const res = await adminFetch(`/api/admin/catalogue-images/products/${encodeURIComponent(selectedProd.id)}/upload`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Upload failed.");
      onNotify("success", `Uploaded ${json.uploadedCount} validated media asset(s) for ${selectedProd.sku}.`);
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Upload failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveImage = async (url: string) => {
    if (!selectedProd) return;
    if (!window.confirm(`Remove this image reference from ${selectedProd.sku}?`)) return;
    setBusy(true);
    try {
      const res = await adminFetch(`/api/admin/catalogue-images/products/${encodeURIComponent(selectedProd.id)}/images`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ urls: [url], confirmed: true })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Delete failed.");
      onNotify("success", `Safely removed image from ${selectedProd.sku}.`);
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Remove failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveLinks = async () => {
    if (!selectedProd) return;
    setBusy(true);
    try {
      const res = await adminFetch(`/api/admin/product-config/products/${encodeURIComponent(selectedProd.id)}/media`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderedImageUrls: prodImages,
          videoUrls: videoInput.split("\n").map((s) => s.trim()).filter(Boolean),
          technicalDiagramUrls: diagramInput.split("\n").map((s) => s.trim()).filter(Boolean)
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Save failed.");
      onNotify("success", "Product video & technical diagram URLs saved.");
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Failed saving media references.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="border border-neutral-200 rounded-xl p-5 bg-white space-y-5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 pb-3">
        <div>
          <h3 className="text-sm font-extrabold text-black flex items-center gap-2">
            <ImageIcon size={16} className="text-[#2D5A4A]" /> Product Media Configuration (Cloudinary Preserved)
          </h3>
          <p className="text-neutral-600 mt-0.5">Reorder main/gallery photos, upload validated files directly, or attach product videos &amp; technical diagrams without bulk deletion.</p>
        </div>
        <Link to="/admin/catalogue-images" className="px-3.5 py-2 rounded-lg border border-neutral-300 bg-white font-bold hover:border-[#2D5A4A]">
          Open Full-Page Gallery →
        </Link>
      </div>

      <ProductSelectorBox products={products} selectedProductId={productId} onSelect={setProductId} />

      {selectedProd && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="font-bold text-black">
              {prodImages.length} Active Image(s) linked to {selectedProd.sku || selectedProd.id}
            </span>
            <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2D5A4A] text-white font-bold cursor-pointer">
              <Upload size={13} /> Add Images to This Product
              <input type="file" multiple accept="image/png,image/jpeg,image/webp" onChange={(e) => handleDirectUpload(e.target.files)} className="hidden" />
            </label>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-3">
            {prodImages.map((u, idx) => (
              <div key={u} className="border border-neutral-200 rounded-xl p-2 bg-neutral-50 space-y-2">
                <div className="aspect-[2/3] bg-white rounded-lg overflow-hidden border border-neutral-200 flex items-center justify-center">
                  <img src={u} alt={`${selectedProd.title} #${idx + 1}`} loading="lazy" className="w-full h-full object-contain" />
                </div>
                <div className="flex items-center justify-between text-[10px] font-mono">
                  <span className="font-bold text-[#2D5A4A]">{idx === 0 ? "PRIMARY" : `#${idx + 1}`}</span>
                  <div className="flex items-center gap-1">
                    <button type="button" disabled={idx === 0 || busy} onClick={() => handleReorderImage(idx, -1)} className="p-1 rounded border border-neutral-300 bg-white disabled:opacity-30 cursor-pointer" title="Move left">
                      <ArrowLeft size={10} />
                    </button>
                    <button type="button" disabled={idx === prodImages.length - 1 || busy} onClick={() => handleReorderImage(idx, 1)} className="p-1 rounded border border-neutral-300 bg-white disabled:opacity-30 cursor-pointer" title="Move right">
                      <ArrowRight size={10} />
                    </button>
                    <button type="button" disabled={busy} onClick={() => handleRemoveImage(u)} className="p-1 rounded border border-red-300 bg-red-50 text-red-700 cursor-pointer" title="Remove">
                      <Trash2 size={10} />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
            <div>
              <label className="block font-bold mb-1">Product Video URLs (one per line)</label>
              <textarea rows={2} value={videoInput} onChange={(e) => setVideoInput(e.target.value)} placeholder="https://..." className="w-full px-3 py-2 border border-neutral-300 rounded-lg font-mono" />
            </div>
            <div>
              <label className="block font-bold mb-1">Technical Diagram URLs (one per line)</label>
              <textarea rows={2} value={diagramInput} onChange={(e) => setDiagramInput(e.target.value)} placeholder="https://..." className="w-full px-3 py-2 border border-neutral-300 rounded-lg font-mono" />
            </div>
          </div>
          <div className="flex justify-end">
            <button type="button" disabled={busy} onClick={handleSaveLinks} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[#2D5A4A] text-[#2D5A4A] font-bold cursor-pointer">
              <Save size={13} /> Save Media URLs
            </button>
          </div>
        </>
      )}
    </div>
  );
};

interface SeoProps {
  globalConfig: GlobalProductConfig;
  categories: CategoryWithCounts[];
  products: Product[];
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onNotify: (type: "success" | "error", text: string) => void;
  onRefresh: () => Promise<void>;
}

export const TabSeoStorefront: React.FC<SeoProps> = ({ globalConfig, categories, products, adminFetch, onNotify, onRefresh }) => {
  const [cfg, setCfg] = useState<GlobalProductConfig>(globalConfig);
  const [savingGlobal, setSavingGlobal] = useState(false);

  const [productId, setProductId] = useState<string>(() => products[0]?.id || "");
  const [seoTitle, setSeoTitle] = useState("");
  const [metaDescription, setMetaDescription] = useState("");
  const [slug, setSlug] = useState("");
  const [canonicalUrl, setCanonicalUrl] = useState("");
  const [searchVisible, setSearchVisible] = useState(true);
  const [featured, setFeatured] = useState(false);
  const [status, setStatus] = useState<"ACTIVE" | "INACTIVE">("ACTIVE");
  const [category, setCategory] = useState("");
  const [displayOrder, setDisplayOrder] = useState(0);
  const [savingProd, setSavingProd] = useState(false);

  useEffect(() => {
    setCfg(globalConfig);
  }, [globalConfig]);

  useEffect(() => {
    const p: any = products.find((x) => x.id === productId);
    if (!p) return;
    setSeoTitle(p.seoTitle || p.metaTitle || p.title || "");
    setMetaDescription(p.metaDescription || p.seoDescription || p.shortDescription || "");
    setSlug(p.slug || "");
    setCanonicalUrl(p.canonicalUrl || (p.slug ? `/product/${p.slug}` : ""));
    setSearchVisible(p.searchVisible !== false);
    setFeatured(Boolean(p.featured || p.isFeatured));
    setStatus(p.status === "INACTIVE" ? "INACTIVE" : "ACTIVE");
    setCategory(p.category || "");
    setDisplayOrder(Number(p.displayOrder || 0));
  }, [productId, products]);

  const handleSaveGlobal = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingGlobal(true);
    try {
      const res = await adminFetch("/api/admin/product-configuration", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cfg)
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Failed saving global storefront configuration.");
      onNotify("success", "Global storefront & SEO configuration saved cleanly.");
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Save failed.");
    } finally {
      setSavingGlobal(false);
    }
  };

  const handleSaveProductSeo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!productId) return;
    setSavingProd(true);
    try {
      const res = await adminFetch(`/api/admin/product-config/products/${encodeURIComponent(productId)}/seo`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          seoTitle,
          metaDescription,
          slug,
          canonicalUrl,
          searchVisible,
          featured,
          status,
          category,
          displayOrder
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Failed saving product SEO.");
      onNotify("success", `Updated product SEO & storefront visibility for /product/${json.slug}.`);
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Product SEO save failed.");
    } finally {
      setSavingProd(false);
    }
  };

  return (
    <div className="space-y-6 text-xs">
      {/* Global Storefront Rules */}
      <form onSubmit={handleSaveGlobal} className="border border-neutral-200 rounded-xl p-5 bg-white space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 pb-3">
          <h3 className="text-sm font-extrabold text-black flex items-center gap-2">
            <Globe size={16} className="text-[#2D5A4A]" /> Global Storefront &amp; SEO Settings
          </h3>
          <button type="submit" disabled={savingGlobal} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2D5A4A] text-white font-bold cursor-pointer">
            <Save size={13} /> Save Global Rules
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block font-bold mb-1">Default Product Sorting</label>
            <select value={cfg.defaultSortOrder} onChange={(e) => setCfg((c) => ({ ...c, defaultSortOrder: e.target.value as any }))} className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white">
              <option value="newest">Newest Arrivals First</option>
              <option value="featured">Featured / Clinical Priority</option>
              <option value="price_asc">Price: Low to High</option>
              <option value="price_desc">Price: High to Low</option>
            </select>
          </div>
          <div>
            <label className="block font-bold mb-1">Products Per Page (8–60)</label>
            <input type="number" min={8} max={60} value={cfg.productsPerPage} onChange={(e) => setCfg((c) => ({ ...c, productsPerPage: Number(e.target.value) || 24 }))} className="w-full px-3 py-2 border border-neutral-300 rounded-lg font-mono" />
          </div>
          <div>
            <label className="block font-bold mb-1">Default Product Visibility</label>
            <select value={cfg.defaultProductVisibility} onChange={(e) => setCfg((c) => ({ ...c, defaultProductVisibility: e.target.value as any }))} className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white">
              <option value="ACTIVE">Active (Visible once approved)</option>
              <option value="INACTIVE">Inactive (Draft / Hidden)</option>
            </select>
          </div>
          <div>
            <label className="block font-bold mb-1">Category Visibility Rule</label>
            <select value={cfg.categoryVisibility} onChange={(e) => setCfg((c) => ({ ...c, categoryVisibility: e.target.value as any }))} className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white">
              <option value="ACTIVE_WITH_PRODUCTS">Active Categories with Products</option>
              <option value="ALL_ACTIVE">All Active Categories</option>
            </select>
          </div>
          <div>
            <label className="block font-bold mb-1">Search Behaviour</label>
            <select value={cfg.searchBehavior} onChange={(e) => setCfg((c) => ({ ...c, searchBehavior: e.target.value as any }))} className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white">
              <option value="TITLE_SKU_MODEL_APP">Name + SKU + Model + Clinical Application</option>
              <option value="TITLE_SKU">Name + SKU</option>
              <option value="TITLE_ONLY">Product Name Only</option>
            </select>
          </div>
          <div>
            <label className="block font-bold mb-1">Out-of-Stock Display</label>
            <select value={cfg.outOfStockBehavior} onChange={(e) => setCfg((c) => ({ ...c, outOfStockBehavior: e.target.value as any }))} className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white">
              <option value="SHOW_BADGE">Show Out-of-Stock / Lead Time Badge</option>
              <option value="CONTACT_TO_ORDER">Contact for Institutional Order</option>
              <option value="HIDE_FROM_LISTING">Hide from Public Listings</option>
            </select>
          </div>
          <div>
            <label className="block font-bold mb-1">Sitemap Inclusion Rule</label>
            <select value={cfg.sitemapInclusion} onChange={(e) => setCfg((c) => ({ ...c, sitemapInclusion: e.target.value as any }))} className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white">
              <option value="ACTIVE_AND_APPROVED_ONLY">Active &amp; Review-Correct Products Only</option>
              <option value="ALL_ACTIVE">All Active Products</option>
            </select>
          </div>
          <div>
            <label className="block font-bold mb-1">SEO Title Suffix</label>
            <input type="text" value={cfg.seoTitleSuffix} onChange={(e) => setCfg((c) => ({ ...c, seoTitleSuffix: e.target.value }))} className="w-full px-3 py-2 border border-neutral-300 rounded-lg" />
          </div>
        </div>

        <div>
          <label className="block font-bold mb-1">Default Meta Description</label>
          <input type="text" value={cfg.defaultMetaDescription} onChange={(e) => setCfg((c) => ({ ...c, defaultMetaDescription: e.target.value }))} className="w-full px-3 py-2 border border-neutral-300 rounded-lg" />
        </div>
      </form>

      {/* Product-Level SEO */}
      <form onSubmit={handleSaveProductSeo} className="border border-neutral-200 rounded-xl p-5 bg-white space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 pb-3">
          <h3 className="text-sm font-extrabold text-black flex items-center gap-2">
            <Package size={16} className="text-[#2D5A4A]" /> Product-Level SEO &amp; Storefront Controls
          </h3>
          <button type="submit" disabled={savingProd || !productId} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2D5A4A] text-white font-bold cursor-pointer disabled:opacity-50">
            <Save size={13} /> Save Product SEO
          </button>
        </div>

        <ProductSelectorBox products={products} selectedProductId={productId} onSelect={setProductId} />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block font-bold mb-1">SEO Title</label>
            <input type="text" value={seoTitle} onChange={(e) => setSeoTitle(e.target.value)} className="w-full px-3 py-2 border border-neutral-300 rounded-lg" />
          </div>
          <div>
            <label className="block font-bold mb-1">Unique URL Slug (preserves redirect alias on change)</label>
            <input type="text" value={slug} onChange={(e) => setSlug(e.target.value)} className="w-full px-3 py-2 border border-neutral-300 rounded-lg font-mono" />
          </div>
          <div>
            <label className="block font-bold mb-1">Canonical URL</label>
            <input type="text" value={canonicalUrl} onChange={(e) => setCanonicalUrl(e.target.value)} className="w-full px-3 py-2 border border-neutral-300 rounded-lg font-mono" />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block font-bold mb-1">Category</label>
              <select value={category} onChange={(e) => setCategory(e.target.value)} className="w-full px-2 py-2 border border-neutral-300 rounded-lg bg-white">
                {categories.map((c) => (
                  <option key={c.slug} value={c.slug}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">Listing Status</label>
              <select value={status} onChange={(e) => setStatus(e.target.value as any)} className="w-full px-2 py-2 border border-neutral-300 rounded-lg bg-white">
                <option value="ACTIVE">ACTIVE</option>
                <option value="INACTIVE">INACTIVE</option>
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">Display Order</label>
              <input type="number" value={displayOrder} onChange={(e) => setDisplayOrder(Number(e.target.value) || 0)} className="w-full px-2 py-2 border border-neutral-300 rounded-lg font-mono" />
            </div>
          </div>
        </div>

        <div>
          <label className="block font-bold mb-1">Meta Description</label>
          <textarea rows={2} value={metaDescription} onChange={(e) => setMetaDescription(e.target.value)} className="w-full px-3 py-2 border border-neutral-300 rounded-lg" />
        </div>

        <div className="flex flex-wrap gap-6">
          <label className="inline-flex items-center gap-2 font-bold cursor-pointer">
            <input type="checkbox" checked={searchVisible} onChange={(e) => setSearchVisible(e.target.checked)} className="accent-[#2D5A4A]" />
            <span>Visible in Site Search</span>
          </label>
          <label className="inline-flex items-center gap-2 font-bold cursor-pointer">
            <input type="checkbox" checked={featured} onChange={(e) => setFeatured(e.target.checked)} className="accent-[#2D5A4A]" />
            <span>Featured Equipment</span>
          </label>
        </div>
      </form>
    </div>
  );
};
