import React, { useEffect } from "react";
import { X, ChevronRight, Check, Home, Grid, Stethoscope } from "lucide-react";
import { Category } from "../types";

interface CategorySelectorModalProps {
  isOpen: boolean;
  onClose: () => void;
  categories: Category[];
  selectedCategory: string;
  selectedSubcategory: string;
  onSelectCategory: (catSlug: string) => void;
  onSelectSubcategory: (catSlug: string, subSlug: string) => void;
  onSelectAllEquipment: () => void;
  onSelectHome: () => void;
}

export const CategorySelectorModal: React.FC<CategorySelectorModalProps> = ({
  isOpen,
  onClose,
  categories,
  selectedCategory,
  selectedSubcategory,
  onSelectCategory,
  onSelectSubcategory,
  onSelectAllEquipment,
  onSelectHome
}) => {
  // Prevent background scrolling while modal is open
  useEffect(() => {
    if (isOpen) {
      const originalStyle = window.getComputedStyle(document.body).overflow;
      document.body.style.overflow = "hidden";
      return () => {
        document.body.style.overflow = originalStyle;
      };
    }
  }, [isOpen]);

  // Support Escape key to close
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/45 backdrop-blur-[2px] transition-opacity animate-in fade-in duration-200"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Drawer Container (Right-aligned slide-over, full height, max-w-sm) */}
      <aside
        className="relative z-10 w-full max-w-sm sm:max-w-md bg-white h-full shadow-2xl flex flex-col animate-in slide-in-from-right duration-250 ease-out"
        role="dialog"
        aria-modal="true"
        aria-label="Category Selection Menu"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-neutral-100 bg-[#FAFAFA]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#EAF5EF] text-[#167A4A] flex items-center justify-center">
              <Stethoscope size={18} />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-black text-[#111111] tracking-tight">
                Equipment Categories
              </h2>
              <p className="text-3xs text-neutral-500 font-medium">
                Choose a category or subcategory
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-neutral-400 hover:text-neutral-800 hover:bg-neutral-200/60 transition-colors cursor-pointer"
            aria-label="Close menu"
          >
            <X size={18} />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
          {/* Section 1: Navigation */}
          <div>
            <div className="text-[10px] font-extrabold text-neutral-400 uppercase tracking-wider px-2 mb-2">
              Navigation
            </div>
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => {
                  onSelectHome();
                  onClose();
                }}
                className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-semibold text-neutral-800 hover:bg-neutral-50 transition-colors text-left cursor-pointer"
              >
                <span className="flex items-center gap-2.5">
                  <Home size={15} className="text-neutral-500" />
                  <span>Home</span>
                </span>
                <ChevronRight size={14} className="text-neutral-300" />
              </button>

              <button
                type="button"
                onClick={() => {
                  onSelectAllEquipment();
                  onClose();
                }}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-semibold transition-colors text-left cursor-pointer ${
                  !selectedCategory
                    ? "bg-[#EAF5EF] text-[#145A38] font-bold border border-[#7AA05A]/30 shadow-2xs"
                    : "text-neutral-800 hover:bg-neutral-50"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Grid size={15} className={!selectedCategory ? "text-[#145A38]" : "text-neutral-500"} />
                  <span>Shop All Equipment</span>
                </span>
                {!selectedCategory ? (
                  <Check size={14} className="text-[#145A38]" />
                ) : (
                  <ChevronRight size={14} className="text-neutral-300" />
                )}
              </button>
            </div>
          </div>

          {/* Section 2: Equipment Categories */}
          <div>
            <div className="text-[10px] font-extrabold text-neutral-400 uppercase tracking-wider px-2 mb-2">
              Equipment Categories
            </div>
            <div className="space-y-1.5">
              {categories.map((cat) => {
                const isCatActive = selectedCategory === cat.slug || selectedCategory === cat.id;
                const subcategories = cat.subcategories || [];

                return (
                  <div key={cat.id} className="rounded-xl overflow-hidden">
                    {/* Main Category Row */}
                    <button
                      type="button"
                      onClick={() => {
                        onSelectCategory(cat.slug || cat.id);
                        onClose();
                      }}
                      className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-semibold transition-all text-left cursor-pointer ${
                        isCatActive
                          ? "bg-[#EAF5EF] text-[#145A38] font-bold border border-[#7AA05A]/30 shadow-2xs"
                          : "text-neutral-800 hover:bg-neutral-50 border border-transparent"
                      }`}
                    >
                      <span className="truncate pr-2">{cat.name}</span>
                      {isCatActive && !selectedSubcategory ? (
                        <Check size={14} className="text-[#145A38] shrink-0" />
                      ) : (
                        <ChevronRight size={14} className="text-neutral-300 shrink-0" />
                      )}
                    </button>

                    {/* Dynamically display actual subcategories under currently selected main category */}
                    {isCatActive && subcategories.length > 0 && (
                      <div className="ml-3 pl-3 my-1.5 border-l-2 border-[#7AA05A]/40 space-y-1 py-1">
                        {/* Option to view all in category */}
                        <button
                          type="button"
                          onClick={() => {
                            onSelectSubcategory(cat.slug || cat.id, "");
                            onClose();
                          }}
                          className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition-colors text-left cursor-pointer ${
                            !selectedSubcategory
                              ? "bg-[#7AA05A]/15 text-[#145A38] font-bold"
                              : "text-neutral-600 hover:text-neutral-900 hover:bg-neutral-100"
                          }`}
                        >
                          <span>All {cat.name}</span>
                          {!selectedSubcategory && <Check size={12} className="text-[#145A38]" />}
                        </button>

                        {/* Each Subcategory */}
                        {subcategories.map((sub) => {
                          const isSubActive = selectedSubcategory === sub.slug || selectedSubcategory === sub.id;
                          return (
                            <button
                              key={sub.id}
                              type="button"
                              onClick={() => {
                                onSelectSubcategory(cat.slug || cat.id, sub.slug || sub.id);
                                onClose();
                              }}
                              className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition-colors text-left cursor-pointer ${
                                isSubActive
                                  ? "bg-[#7AA05A]/20 text-[#145A38] font-bold"
                                  : "text-neutral-600 hover:text-neutral-900 hover:bg-neutral-100"
                              }`}
                            >
                              <span className="truncate pr-1">• {sub.name}</span>
                              {isSubActive && <Check size={12} className="text-[#145A38] shrink-0" />}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer info */}
        <div className="px-5 py-3 border-t border-neutral-100 bg-[#FAFAFA] text-center text-3xs text-neutral-400">
          DR.MEDEX Global Certified Medical Equipment
        </div>
      </aside>
    </div>
  );
};
