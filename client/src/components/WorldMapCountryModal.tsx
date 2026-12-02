import React, { useMemo, useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { Globe, Search, X, Check, MapPin } from "lucide-react";
import { geoNaturalEarth1, geoPath } from "d3-geo";
import { feature } from "topojson-client";
import worldAtlasCountries from "world-atlas/countries-110m.json";
import allWorldCountries from "../data/geo/countries.json";
import { useCurrency } from "../context/CurrencyContext";

interface WorldMapCountryModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const ATLAS_NAME_TO_ALPHA2: Record<string, string> = {
  "United States of America": "US",
  "Dem. Rep. Congo": "CD",
  "Congo": "CG",
  "Dominican Rep.": "DO",
  "Russia": "RU",
  "S. Sudan": "SS",
  "Central African Rep.": "CF",
  "Eq. Guinea": "GQ",
  "eSwatini": "SZ",
  "Bosnia and Herz.": "BA",
  "Macedonia": "MK",
  "North Macedonia": "MK",
  "Côte d'Ivoire": "CI",
  "South Korea": "KR",
  "North Korea": "KP",
  "Taiwan": "TW",
  "Czechia": "CZ",
  "Myanmar": "MM",
  "Syria": "SY",
  "Laos": "LA",
  "Vietnam": "VN",
  "Iran": "IR",
  "Tanzania": "TZ",
  "Venezuela": "VE",
  "Bolivia": "BO",
  "Moldova": "MD",
  "Brunei": "BN",
  "Solomon Is.": "SB",
  "Falkland Is.": "GB",
  "Fr. S. Antarctic Lands": "FR",
  "Palestine": "PS",
  "W. Sahara": "MA",
  "Somaliland": "SO",
  "Kosovo": "RS",
  "N. Cyprus": "CY",
  "Greenland": "DK",
  "Puerto Rico": "US",
  "New Caledonia": "FR"
};

interface MapFeatureItem {
  key: string;
  name: string;
  alpha2: string | null;
  pathD: string;
}

export const WorldMapCountryModal: React.FC<WorldMapCountryModalProps> = ({ isOpen, onClose }) => {
  const { currentCountry, countries: configuredMarkets, setCountry } = useCurrency();
  const [searchQuery, setSearchQuery] = useState("");
  const [hoveredCode, setHoveredCode] = useState<string | null>(null);
  const [hoveredName, setHoveredName] = useState<string>("");

  useEffect(() => {
    if (!isOpen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleEsc);
    return () => window.removeEventListener("keydown", handleEsc);
  }, [isOpen, onClose]);

  const activeConfiguredMap = useMemo(() => {
    const map = new Map<string, { code: string; name: string; flag: string; currency: string; symbol: string }>();
    for (const c of configuredMarkets) {
      map.set(c.code.toUpperCase(), {
        code: c.code.toUpperCase(),
        name: c.name,
        flag: c.flag,
        currency: c.currency,
        symbol: c.symbol
      });
    }
    return map;
  }, [configuredMarkets]);

  // Unified list of all countries worldwide enriched with configured currency rules
  const unifiedCountries = useMemo(() => {
    const baseNameMap = new Map<string, string>();
    const list = (allWorldCountries as any[]).map((raw) => {
      const code = String(raw.code || "").toUpperCase();
      baseNameMap.set(String(raw.name || "").toLowerCase(), code);
      const market = activeConfiguredMap.get(code);
      return {
        code,
        name: market?.name || String(raw.name || code),
        flag: market?.flag || String(raw.flag || "🌐"),
        currency: market?.currency || String(raw.currency || "USD"),
        symbol: market?.symbol || String(raw.symbol || "$").trim(),
        isFeaturedMarket: Boolean(market)
      };
    });

    // Ensure any custom market added via Admin Panel is also present
    for (const m of configuredMarkets) {
      if (!list.some((item) => item.code === m.code.toUpperCase())) {
        list.push({
          code: m.code.toUpperCase(),
          name: m.name,
          flag: m.flag || "🌐",
          currency: m.currency,
          symbol: m.symbol,
          isFeaturedMarket: true
        });
      }
    }

    list.sort((a, b) => {
      if (a.code === currentCountry.code) return -1;
      if (b.code === currentCountry.code) return 1;
      if (a.isFeaturedMarket !== b.isFeaturedMarket) return a.isFeaturedMarket ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    return { list, baseNameMap };
  }, [activeConfiguredMap, configuredMarkets, currentCountry.code]);

  const mapFeatures: MapFeatureItem[] = useMemo(() => {
    const topo = worldAtlasCountries as any;
    const fc = feature(topo, topo.objects.countries) as any;
    const projection = geoNaturalEarth1().scale(165).translate([450, 245]);
    const pathGenerator = geoPath().projection(projection);

    return (fc.features || [])
      .map((feat: any, index: number) => {
        const rawName = String(feat.properties?.name || "");
        if (rawName === "Antarctica") return null;
        const alpha2 =
          ATLAS_NAME_TO_ALPHA2[rawName] ||
          unifiedCountries.baseNameMap.get(rawName.toLowerCase()) ||
          null;
        const d = pathGenerator(feat);
        if (!d) return null;
        return {
          key: `${feat.id || rawName || index}-${index}`,
          name: rawName,
          alpha2,
          pathD: d
        };
      })
      .filter(Boolean) as MapFeatureItem[];
  }, [unifiedCountries.baseNameMap]);

  const filteredCountries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return unifiedCountries.list;
    return unifiedCountries.list.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        c.currency.toLowerCase().includes(q)
    );
  }, [searchQuery, unifiedCountries.list]);

  const hoveredCountryInfo = useMemo(() => {
    if (!hoveredCode) return null;
    return unifiedCountries.list.find((c) => c.code === hoveredCode) || null;
  }, [hoveredCode, unifiedCountries.list]);

  if (!isOpen || typeof document === "undefined") return null;

  const handleSelectCountry = (code: string) => {
    setCountry(code);
    onClose();
  };

  return createPortal(
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Interactive World Map & Country Selector"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="px-5 py-4 border-b border-neutral-200 flex items-center justify-between gap-4 bg-white">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-black text-[#111111] flex items-center gap-2">
              <Globe size={18} className="text-[#2D5A4A] shrink-0" />
              <span className="truncate">Select Country / Region Market</span>
            </h2>
            <p className="text-[11px] sm:text-xs text-neutral-500 mt-0.5">
              Active Market:{" "}
              <strong className="text-[#2D5A4A]">
                {currentCountry.flag} {currentCountry.name} — {currentCountry.currency} ({currentCountry.symbol})
              </strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-neutral-400 hover:text-neutral-900 hover:bg-neutral-100 transition-colors cursor-pointer shrink-0"
            aria-label="Close world map"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body: Interactive SVG World Map + Searchable Country Directory */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
          {/* Interactive World Map Canvas */}
          <div className="lg:col-span-7 bg-[#F6FAF7] border-b lg:border-b-0 lg:border-r border-neutral-200 p-3 sm:p-5 flex flex-col justify-between min-h-[220px] sm:min-h-[320px]">
            <div className="flex items-center justify-between gap-2 mb-2 text-[11px]">
              <span className="font-bold text-[#2D5A4A] flex items-center gap-1.5">
                <MapPin size={13} />
                <span>Click any country on the map</span>
              </span>
              {hoveredCountryInfo ? (
                <span className="px-2.5 py-0.5 rounded-full bg-white border border-[#7AA05A]/40 text-[#2D5A4A] font-bold shadow-2xs truncate max-w-[220px]">
                  {hoveredCountryInfo.flag} {hoveredCountryInfo.name} · {hoveredCountryInfo.currency}
                </span>
              ) : hoveredName ? (
                <span className="px-2.5 py-0.5 rounded-full bg-white border border-neutral-200 text-neutral-600 font-semibold truncate max-w-[200px]">
                  {hoveredName}
                </span>
              ) : (
                <span className="text-neutral-500">190+ Countries Supported</span>
              )}
            </div>

            <div className="flex-1 flex items-center justify-center w-full overflow-hidden rounded-xl bg-white border border-[#DCECE3] shadow-2xs p-1 sm:p-2">
              <svg
                viewBox="0 0 900 450"
                className="w-full h-auto max-h-[260px] sm:max-h-[380px] select-none"
                role="img"
                aria-label="Interactive World Country Map"
              >
                {mapFeatures.map((feat) => {
                  const isSelected = Boolean(feat.alpha2 && feat.alpha2 === currentCountry.code);
                  const isHovered = Boolean(feat.alpha2 && feat.alpha2 === hoveredCode);
                  const isConfigured = Boolean(feat.alpha2 && activeConfiguredMap.has(feat.alpha2));

                  const fill = isSelected
                    ? "#2D5A4A"
                    : isHovered
                    ? "#7AA05A"
                    : isConfigured
                    ? "#CFE3D7"
                    : "#E5ECE8";

                  return (
                    <path
                      key={feat.key}
                      d={feat.pathD}
                      fill={fill}
                      stroke="#FFFFFF"
                      strokeWidth={isSelected ? 1.1 : 0.55}
                      className={feat.alpha2 ? "cursor-pointer transition-colors duration-100" : "opacity-75"}
                      onMouseEnter={() => {
                        setHoveredCode(feat.alpha2);
                        setHoveredName(feat.name);
                      }}
                      onMouseLeave={() => {
                        setHoveredCode(null);
                        setHoveredName("");
                      }}
                      onClick={() => {
                        if (feat.alpha2) handleSelectCountry(feat.alpha2);
                      }}
                    >
                      <title>
                        {feat.alpha2
                          ? `${feat.name} (${feat.alpha2})`
                          : feat.name}
                      </title>
                    </path>
                  );
                })}
              </svg>
            </div>

            <div className="mt-2.5 flex items-center justify-between flex-wrap gap-2 text-[10px] text-neutral-500">
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#2D5A4A] inline-block" /> Selected
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#CFE3D7] inline-block border border-[#7AA05A]/30" /> Direct Market
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#E5ECE8] inline-block" /> Global Supported
                </span>
              </div>
              <span>Prices &amp; checkout update automatically</span>
            </div>
          </div>

          {/* Right Column: Search & All Countries Directory */}
          <div className="lg:col-span-5 flex flex-col min-h-0 max-h-[340px] lg:max-h-[480px] bg-white">
            <div className="p-3.5 border-b border-neutral-100">
              <div className="relative">
                <Search size={14} className="absolute left-3 top-2.5 text-neutral-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search country, ISO code or currency..."
                  className="w-full pl-8 pr-8 py-2 text-xs bg-neutral-50 border border-neutral-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#7AA05A] text-neutral-900"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className="absolute right-2.5 top-2 text-neutral-400 hover:text-neutral-700 cursor-pointer"
                    aria-label="Clear search"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-2.5 space-y-1">
              {filteredCountries.length === 0 ? (
                <p className="text-xs text-neutral-500 text-center py-8">
                  No matching countries found.
                </p>
              ) : (
                filteredCountries.map((c) => {
                  const isSelected = c.code === currentCountry.code;
                  return (
                    <button
                      key={c.code}
                      type="button"
                      onClick={() => handleSelectCountry(c.code)}
                      onMouseEnter={() => setHoveredCode(c.code)}
                      onMouseLeave={() => setHoveredCode(null)}
                      className={`w-full px-3 py-2 rounded-xl flex items-center justify-between text-left transition-colors cursor-pointer ${
                        isSelected
                          ? "bg-[#EAF5EF] border border-[#7AA05A]/45 text-[#2D5A4A]"
                          : "hover:bg-neutral-50 border border-transparent text-neutral-800"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="text-lg leading-none shrink-0">{c.flag}</span>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-neutral-900 truncate">
                            {c.name}
                          </div>
                          <div className="text-[10px] text-neutral-500">
                            <span className="font-semibold text-[#2D5A4A]">{c.currency}</span> ({c.symbol}) · {c.code}
                          </div>
                        </div>
                      </div>
                      {isSelected && <Check size={15} className="text-[#2D5A4A] shrink-0" />}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
