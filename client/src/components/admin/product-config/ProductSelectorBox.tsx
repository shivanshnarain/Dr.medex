import React, { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { Product } from "../../../types";

interface ProductSelectorProps {
  products: Product[];
  selectedProductId: string;
  onSelect: (productId: string) => void;
  label?: string;
}

export const ProductSelectorBox: React.FC<ProductSelectorProps> = ({
  products,
  selectedProductId,
  onSelect,
  label = "Target Medical Equipment Product"
}) => {
  const [filterText, setFilterText] = useState("");
  const filtered = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return products.slice(0, 120);
    return products
      .filter(
        (p) =>
          String(p.title || p.productName || "").toLowerCase().includes(q) ||
          String(p.sku || (p as any).SKU || "").toLowerCase().includes(q) ||
          String(p.modelNumber || "").toLowerCase().includes(q)
      )
      .slice(0, 120);
  }, [products, filterText]);

  return (
    <div className="p-3.5 rounded-xl border border-neutral-200 bg-neutral-50/70 grid grid-cols-1 md:grid-cols-2 gap-3 items-end">
      <div>
        <label className="block text-[11px] font-bold uppercase tracking-wider text-neutral-600 mb-1">
          {label}
        </label>
        <div className="relative">
          <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Filter dropdown by product name, SKU, or model..."
            className="w-full pl-8 pr-3 py-2 border border-neutral-300 rounded-lg text-xs bg-white"
          />
        </div>
      </div>
      <div>
        <label className="block text-[11px] font-bold uppercase tracking-wider text-neutral-600 mb-1">
          Selected Equipment ({filtered.length} matching)
        </label>
        <select
          value={selectedProductId}
          onChange={(e) => onSelect(e.target.value)}
          className="w-full px-3 py-2 border border-neutral-300 rounded-lg text-xs font-semibold bg-white"
        >
          <option value="">-- Choose a product --</option>
          {filtered.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title || p.productName} ({p.sku || (p as any).SKU || p.id})
            </option>
          ))}
        </select>
      </div>
    </div>
  );
};
