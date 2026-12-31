import React, { useMemo, useState } from "react";
import { AlertTriangle, ExternalLink, FileText, Plus, Trash2, Upload } from "lucide-react";
import { Product } from "../../../types";
import { ProductDocumentRecord, ProductModelRecord, ProductSelectorBox } from "./configTypes";

interface Props {
  documents: ProductDocumentRecord[];
  documentTypes: string[];
  products: Product[];
  models: ProductModelRecord[];
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onNotify: (type: "success" | "error", text: string) => void;
  onRefresh: () => Promise<void>;
}

const DEFAULT_DOC_TYPES = [
  "Product Brochure",
  "Product Datasheet",
  "User Manual",
  "Installation Manual",
  "Technical Document",
  "Certificate",
  "Declaration of Conformity",
  "Quality Certification",
  "Warranty Document",
  "Other Supporting Documents"
];

export const TabDocumentation: React.FC<Props> = ({
  documents,
  documentTypes,
  products,
  models,
  adminFetch,
  onNotify,
  onRefresh
}) => {
  const types = documentTypes.length > 0 ? documentTypes : DEFAULT_DOC_TYPES;

  const [productId, setProductId] = useState<string>(() => products[0]?.id || "");
  const [name, setName] = useState("");
  const [documentType, setDocumentType] = useState<string>(types[0]);
  const [modelId, setModelId] = useState("");
  const [version, setVersion] = useState("1.0");
  const [issueDate, setIssueDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [expiryDate, setExpiryDate] = useState("");
  const [visibility, setVisibility] = useState<"public" | "admin">("public");
  const [status, setStatus] = useState<"active" | "draft">("active");
  const [verified, setVerified] = useState(true);
  const [fileUrl, setFileUrl] = useState("");
  const [fileBase64, setFileBase64] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const [busy, setBusy] = useState(false);

  const [filterType, setFilterType] = useState("ALL");
  const [deleteTarget, setDeleteTarget] = useState<ProductDocumentRecord | null>(null);

  const productModels = useMemo(() => models.filter((m) => m.productId === productId), [models, productId]);

  const handleFilePick = (file: File | null) => {
    if (!file) return;
    const okMimes = new Set(["application/pdf", "image/png", "image/jpeg", "image/webp"]);
    if (!okMimes.has(file.type)) {
      onNotify("error", "Allowed formats: PDF, PNG, JPEG, or WebP.");
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      onNotify("error", "Document exceeds 15 MB limit.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setFileBase64(String(reader.result || ""));
      setFileName(file.name);
      if (!name.trim()) setName(file.name.replace(/\.[^.]+$/, ""));
    };
    reader.readAsDataURL(file);
  };

  const handleSaveDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!productId || !name.trim() || (!fileBase64 && !fileUrl.trim())) {
      onNotify("error", "Select a product, enter a Document Name, and attach a PDF/image file or URL.");
      return;
    }
    setBusy(true);
    try {
      const res = await adminFetch("/api/admin/product-config/documents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productId,
          modelId: modelId || null,
          name: name.trim(),
          documentType,
          version: version.trim() || "1.0",
          issueDate,
          expiryDate: expiryDate || null,
          visibility,
          status,
          verified,
          fileUrl: fileUrl.trim() || undefined,
          fileBase64: fileBase64 || undefined
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Document upload failed.");
      setName("");
      setFileUrl("");
      setFileBase64(null);
      setFileName("");
      setExpiryDate("");
      onNotify("success", `Document "${json.document?.name}" saved with expiry/visibility rules.`);
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Failed saving document.");
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      const res = await adminFetch(`/api/admin/product-config/documents/${encodeURIComponent(deleteTarget.id)}?confirmed=true`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmed: true })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.message || "Delete failed.");
      setDeleteTarget(null);
      onNotify("success", "Document deleted safely.");
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Could not delete document.");
    } finally {
      setBusy(false);
    }
  };

  const filteredDocs = useMemo(
    () => documents.filter((d) => filterType === "ALL" || d.documentType === filterType),
    [documents, filterType]
  );

  return (
    <div className="space-y-6">
      <form onSubmit={handleSaveDoc} className="border border-neutral-200 rounded-xl p-5 bg-white space-y-4">
        <div>
          <h3 className="text-sm font-extrabold text-black flex items-center gap-2">
            <FileText size={16} className="text-[#2D5A4A]" /> Attach Product Document / Compliance Certificate
          </h3>
          <p className="text-xs text-neutral-600 mt-0.5">
            Expired or unverified certificates are automatically withheld from public customer pages.
          </p>
        </div>

        <ProductSelectorBox products={products} selectedProductId={productId} onSelect={setProductId} />

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block font-bold mb-1">Document Name *</label>
            <input type="text" required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. G-400 Technical Datasheet" className="w-full px-3 py-2 border border-neutral-300 rounded-lg" />
          </div>
          <div>
            <label className="block font-bold mb-1">Document Type *</label>
            <select value={documentType} onChange={(e) => setDocumentType(e.target.value)} className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white">
              {types.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-bold mb-1">Related Model (Optional)</label>
            <select value={modelId} onChange={(e) => setModelId(e.target.value)} className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white">
              <option value="">All / Standard Unit</option>
              {productModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.modelName || m.variantName} ({m.internalSku})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-bold mb-1">Version</label>
            <input type="text" value={version} onChange={(e) => setVersion(e.target.value)} className="w-full px-3 py-2 border border-neutral-300 rounded-lg font-mono" />
          </div>
          <div>
            <label className="block font-bold mb-1">Issue Date</label>
            <input type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} className="w-full px-3 py-2 border border-neutral-300 rounded-lg" />
          </div>
          <div>
            <label className="block font-bold mb-1">Expiry Date (Optional)</label>
            <input type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} className="w-full px-3 py-2 border border-neutral-300 rounded-lg" />
          </div>
          <div>
            <label className="block font-bold mb-1">Visibility</label>
            <select value={visibility} onChange={(e) => setVisibility(e.target.value as any)} className="w-full px-3 py-2 border border-neutral-300 rounded-lg bg-white">
              <option value="public">Public (Storefront Customer Page)</option>
              <option value="admin">Admin Only (Internal)</option>
            </select>
          </div>
          <div>
            <label className="block font-bold mb-1">Status &amp; Verification</label>
            <div className="flex items-center gap-2">
              <select value={status} onChange={(e) => setStatus(e.target.value as any)} className="px-2.5 py-2 border border-neutral-300 rounded-lg bg-white">
                <option value="active">Active</option>
                <option value="draft">Draft</option>
              </select>
              <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer">
                <input type="checkbox" checked={verified} onChange={(e) => setVerified(e.target.checked)} className="accent-[#2D5A4A]" />
                <span>Verified</span>
              </label>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs items-center">
          <label className="flex items-center gap-2 px-3 py-2.5 rounded-lg border border-dashed border-neutral-300 hover:border-[#2D5A4A] bg-neutral-50 cursor-pointer">
            <Upload size={15} className="text-[#2D5A4A] shrink-0" />
            <span className="truncate font-semibold">{fileName || "Upload PDF / Image Document (max 15 MB)"}</span>
            <input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" onChange={(e) => handleFilePick(e.target.files?.[0] || null)} className="hidden" />
          </label>
          <input
            type="url"
            value={fileUrl}
            onChange={(e) => setFileUrl(e.target.value)}
            placeholder="...or paste existing HTTPS document URL"
            className="px-3 py-2.5 border border-neutral-300 rounded-lg"
          />
        </div>

        <div className="flex justify-end">
          <button type="submit" disabled={busy || !productId} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2D5A4A] hover:bg-[#23473A] text-white text-xs font-bold cursor-pointer disabled:opacity-50">
            <Plus size={14} /> Upload &amp; Attach Document
          </button>
        </div>
      </form>

      {/* Documents Repository Table */}
      <div className="border border-neutral-200 rounded-xl overflow-hidden bg-white">
        <div className="p-3.5 bg-neutral-50 border-b border-neutral-200 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-extrabold uppercase text-neutral-700">Attached Product Documents ({filteredDocs.length})</span>
          <select value={filterType} onChange={(e) => setFilterType(e.target.value)} className="px-3 py-1.5 border border-neutral-300 rounded-lg bg-white font-semibold">
            <option value="ALL">All Document Types</option>
            {types.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>

        {filteredDocs.length === 0 ? (
          <p className="p-8 text-center text-xs text-neutral-500">No medical documentation attached yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-neutral-50 border-b border-neutral-200 text-neutral-600 uppercase text-[10px] font-bold">
                <tr>
                  <th className="px-4 py-2.5">Document / Version</th>
                  <th className="px-4 py-2.5">Type</th>
                  <th className="px-4 py-2.5">Product / SKU</th>
                  <th className="px-4 py-2.5">Dates / Expiry</th>
                  <th className="px-4 py-2.5">Visibility / Status</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {filteredDocs.map((doc) => (
                  <tr key={doc.id} className="hover:bg-neutral-50">
                    <td className="px-4 py-2.5">
                      <div className="font-bold text-black">{doc.name}</div>
                      <div className="text-[11px] font-mono text-neutral-500">v{doc.version}</div>
                    </td>
                    <td className="px-4 py-2.5 font-semibold">{doc.documentType}</td>
                    <td className="px-4 py-2.5">
                      <div className="truncate max-w-[180px]">{doc.productTitle || doc.productId}</div>
                      <div className="text-[11px] font-mono text-neutral-500">{doc.productSku || "—"}</div>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px]">
                      <div>Issued: {doc.issueDate}</div>
                      <div className={doc.isExpired ? "text-red-700 font-bold" : "text-neutral-500"}>
                        Exp: {doc.expiryDate || "No expiry"}{doc.isExpired ? " (EXPIRED)" : ""}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 space-x-1">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold border bg-white border-neutral-300 uppercase">
                        {doc.visibility}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold border uppercase ${
                          doc.isExpired || doc.effectiveStatus === "expired"
                            ? "bg-red-50 text-red-700 border-red-300"
                            : doc.verified && doc.effectiveStatus === "active"
                            ? "bg-[#F3F8EE] text-[#2D5A4A] border-[#7AA05A]"
                            : "bg-amber-50 text-amber-800 border-amber-300"
                        }`}
                      >
                        {doc.isExpired ? "expired" : !doc.verified ? "unverified" : doc.effectiveStatus}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-2">
                      <a href={doc.fileUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-neutral-300 bg-white font-bold">
                        <ExternalLink size={11} /> Preview
                      </a>
                      <button type="button" onClick={() => setDeleteTarget(doc)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-300 bg-red-50 text-red-700 font-bold cursor-pointer">
                        <Trash2 size={11} /> Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl text-xs">
            <h4 className="text-sm font-extrabold text-red-700 flex items-center gap-2">
              <AlertTriangle size={16} /> Delete Document "{deleteTarget.name}"?
            </h4>
            <p className="text-neutral-600">This removes the document reference and cleans exclusively hosted document storage.</p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDeleteTarget(null)} className="px-3.5 py-1.5 rounded-lg border border-neutral-300 font-bold cursor-pointer">
                Cancel
              </button>
              <button type="button" disabled={busy} onClick={handleConfirmDelete} className="px-4 py-1.5 rounded-lg bg-red-600 text-white font-bold cursor-pointer">
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
