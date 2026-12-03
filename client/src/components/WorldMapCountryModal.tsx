import React, { useMemo, useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { Globe, Search, X, Check, RotateCcw } from "lucide-react";
import { geoNaturalEarth1, geoPath, geoArea } from "d3-geo";
import { feature } from "topojson-client";
import worldAtlasCountries from "world-atlas/countries-110m.json";
import allWorldCountries from "../data/geo/countries.json";
import { useCurrency, resolveCountryByCode } from "../context/CurrencyContext";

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

// Coordinates [lon, lat] for micro-states/islands omitted at 110m resolution
const MICRO_COUNTRY_LON_LAT: Record<string, [number, number]> = {
  SG: [103.8198, 1.3521],
  BH: [50.5577, 26.0667],
  HK: [114.1694, 22.3193],
  MO: [113.5439, 22.1987],
  MV: [73.2207, 3.2028],
  MT: [14.5146, 35.8997],
  MU: [57.5522, -20.3484],
  MC: [7.4246, 43.7384],
  SC: [55.492, -4.6796],
  BB: [-59.5432, 13.1939]
};

const SVG_WIDTH = 900;
const SVG_HEIGHT = 450;

interface CountryFocusGeometry {
  centroid: [number, number];
  bounds: [[number, number], [number, number]];
}

interface MapFeatureItem {
  key: string;
  name: string;
  alpha2: string | null;
  pathD: string;
  focus: CountryFocusGeometry | null;
}

function getLargestPolygonFeature(feat: any): any {
  if (feat?.geometry?.type !== "MultiPolygon" || !Array.isArray(feat.geometry.coordinates)) {
    return feat;
  }
  let bestPoly: any = null;
  let bestArea = -1;
  for (const polyCoords of feat.geometry.coordinates) {
    const candidate = {
      type: "Feature" as const,
      properties: feat.properties,
      geometry: { type: "Polygon" as const, coordinates: polyCoords }
    };
    const area = geoArea(candidate);
    if (area > bestArea) {
      bestArea = area;
      bestPoly = candidate;
    }
  }
  return bestPoly || feat;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export const WorldMapCountryModal: React.FC<WorldMapCountryModalProps> = ({ isOpen, onClose }) => {
  const navigate = useNavigate();
  const { currentCountry, countries: configuredMarkets, exchangeRates, setCountry } = useCurrency();
  const [searchQuery, setSearchQuery] = useState("");
  const [hoveredCode, setHoveredCode] = useState<string | null>(null);
  const [previewCode, setPreviewCode] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setPreviewCode(null);
    setHoveredCode(null);
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleEsc);
    return () => window.removeEventListener("keydown", handleEsc);
  }, [isOpen, onClose]);

  // Unified list of all countries worldwide using the single authoritative currency resolver
  const unifiedCountries = useMemo(() => {
    const baseNameMap = new Map<string, string>();
    const list = (allWorldCountries as any[]).map((raw) => {
      const code = String(raw.code || "").toUpperCase();
      baseNameMap.set(String(raw.name || "").toLowerCase(), code);
      const resolved = resolveCountryByCode(code, configuredMarkets, exchangeRates);
      return {
        code: resolved.code,
        name: resolved.name,
        flag: resolved.flag,
        currency: resolved.currency,
        symbol: resolved.symbol,
        isFeaturedMarket: configuredMarkets.some((m) => m.code.toUpperCase() === code)
      };
    });

    for (const m of configuredMarkets) {
      const upper = m.code.toUpperCase();
      if (!list.some((item) => item.code === upper)) {
        list.push({
          code: upper,
          name: m.name,
          flag: m.flag || "🌐",
          currency: m.currency,
          symbol: m.symbol,
          isFeaturedMarket: true
        });
      }
    }

    // Ensure key ISO 3166-1 territories present on world map also resolve with local ISO currency
    for (const terrCode of ["TW", "HK", "MO", "PR", "GL", "FK", "NC"]) {
      baseNameMap.set(resolveCountryByCode(terrCode, configuredMarkets, exchangeRates).name.toLowerCase(), terrCode);
      if (!list.some((item) => item.code === terrCode)) {
        const resolved = resolveCountryByCode(terrCode, configuredMarkets, exchangeRates);
        list.push({
          code: resolved.code,
          name: resolved.name,
          flag: resolved.flag,
          currency: resolved.currency,
          symbol: resolved.symbol,
          isFeaturedMarket: false
        });
      }
    }

    const activeCode = (previewCode || currentCountry.code).toUpperCase();
    list.sort((a, b) => {
      if (a.code === activeCode) return -1;
      if (b.code === activeCode) return 1;
      if (a.isFeaturedMarket !== b.isFeaturedMarket) return a.isFeaturedMarket ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    return { list, baseNameMap };
  }, [configuredMarkets, exchangeRates, currentCountry.code, previewCode]);

  const { mapFeatures, focusMap } = useMemo(() => {
    const topo = worldAtlasCountries as any;
    const fc = feature(topo, topo.objects.countries) as any;
    const projection = geoNaturalEarth1().scale(165).translate([450, 245]);
    const pathGenerator = geoPath().projection(projection);
    const focusLookup = new Map<string, CountryFocusGeometry>();

    const features: MapFeatureItem[] = (fc.features || [])
      .map((feat: any, index: number) => {
        const rawName = String(feat.properties?.name || "");
        if (rawName === "Antarctica") return null;
        const alpha2 =
          ATLAS_NAME_TO_ALPHA2[rawName] ||
          unifiedCountries.baseNameMap.get(rawName.toLowerCase()) ||
          null;
        const d = pathGenerator(feat);
        if (!d) return null;

        let focus: CountryFocusGeometry | null = null;
        const primary = getLargestPolygonFeature(feat);
        const centroid = pathGenerator.centroid(primary);
        let bounds = pathGenerator.bounds(primary);

        if (
          Array.isArray(centroid) &&
          Number.isFinite(centroid[0]) &&
          Number.isFinite(centroid[1]) &&
          Array.isArray(bounds) &&
          Number.isFinite(bounds[0][0]) &&
          Number.isFinite(bounds[1][0])
        ) {
          // Handle antimeridian-wrapping countries (e.g. Russia, Fiji) without spanning full width
          if (bounds[1][0] - bounds[0][0] > 420) {
            const halfW = alpha2 === "RU" ? 165 : 110;
            bounds = [
              [Math.max(0, centroid[0] - halfW), bounds[0][1]],
              [Math.min(SVG_WIDTH, centroid[0] + halfW), bounds[1][1]]
            ];
          }
          focus = { centroid: [centroid[0], centroid[1]], bounds };
          if (alpha2 && !focusLookup.has(alpha2)) {
            focusLookup.set(alpha2, focus);
          }
        }

        return {
          key: `${feat.id || rawName || index}-${index}`,
          name: rawName,
          alpha2,
          pathD: d,
          focus
        };
      })
      .filter(Boolean) as MapFeatureItem[];

    // Register projected micro-countries not present at 110m resolution
    for (const [code, lonLat] of Object.entries(MICRO_COUNTRY_LON_LAT)) {
      if (!focusLookup.has(code)) {
        const pt = projection(lonLat);
        if (pt && Number.isFinite(pt[0]) && Number.isFinite(pt[1])) {
          focusLookup.set(code, {
            centroid: [pt[0], pt[1]],
            bounds: [
              [pt[0] - 8, pt[1] - 8],
              [pt[0] + 8, pt[1] + 8]
            ]
          });
        }
      }
    }

    return { mapFeatures: features, focusMap: focusLookup };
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

  const activeSelectionCode = (previewCode || currentCountry.code).toUpperCase();

  const previewCountry = useMemo(() => {
    if (!previewCode) return null;
    return unifiedCountries.list.find((c) => c.code === previewCode) || null;
  }, [previewCode, unifiedCountries.list]);

  const zoomTransform = useMemo(() => {
    if (!previewCode) {
      return { scale: 1, tx: 0, ty: 0, focus: null as CountryFocusGeometry | null };
    }
    const focus = focusMap.get(previewCode) || null;
    if (!focus) {
      return { scale: 1, tx: 0, ty: 0, focus: null as CountryFocusGeometry | null };
    }
    const [[x0, y0], [x1, y1]] = focus.bounds;
    const boxW = Math.max(95, (x1 - x0) * 1.45);
    const boxH = Math.max(60, (y1 - y0) * 1.45);
    const scale = clamp(Math.min(SVG_WIDTH / boxW, SVG_HEIGHT / boxH), 1.4, 5.2);
    const fx = (x0 + x1) / 2;
    const fy = (y0 + y1) / 2;
    const tx = clamp(SVG_WIDTH / 2 - fx * scale, SVG_WIDTH - SVG_WIDTH * scale, 0);
    const ty = clamp(SVG_HEIGHT / 2 - fy * scale, SVG_HEIGHT - SVG_HEIGHT * scale, 0);
    return { scale, tx, ty, focus };
  }, [previewCode, focusMap]);

  if (!isOpen || typeof document === "undefined") return null;

  const handleSelectAndZoomCountry = (code: string) => {
    const upper = code.toUpperCase();
    setCountry(upper);
    setPreviewCode(upper);
  };

  const handleOpenHomepage = () => {
    onClose();
    navigate("/");
  };

  return createPortal(
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Select Country"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Clean White Modal Header */}
        <div className="px-5 py-4 border-b border-neutral-200 flex items-center justify-between gap-4 bg-white">
          <h2 className="text-base sm:text-lg font-black text-[#111111] flex items-center gap-2 min-w-0">
            <Globe size={18} className="text-[#2D5A4A] shrink-0" />
            <span className="truncate">Select Country</span>
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-neutral-400 hover:text-[#2D5A4A] hover:bg-[#EAF5EF] transition-colors cursor-pointer shrink-0"
            aria-label="Close country selector"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body: Interactive Grey + MEDEX Light-Green Border World Map + Searchable Country Directory */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden bg-white">
          {/* Interactive World Map Canvas */}
          <div className="lg:col-span-7 bg-white border-b lg:border-b-0 lg:border-r border-neutral-200 p-3 sm:p-5 flex items-center justify-center min-h-[220px] sm:min-h-[340px]">
            <div className="relative w-full h-full flex items-center justify-center overflow-hidden rounded-xl bg-white border border-neutral-200 p-1 sm:p-2">
              {previewCode && (
                <button
                  type="button"
                  onClick={() => setPreviewCode(null)}
                  className="absolute top-2.5 right-2.5 z-10 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/95 hover:bg-[#EAF5EF] text-[#2D5A4A] border border-[#7AA05A]/45 text-[11px] font-bold shadow-xs transition-colors cursor-pointer"
                  aria-label="Reset to World View"
                >
                  <RotateCcw size={12} />
                  <span>World View</span>
                </button>
              )}

              <svg
                viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
                className="w-full h-auto max-h-[260px] sm:max-h-[390px] select-none"
                role="img"
                aria-label="Interactive World Map"
              >
                <g
                  transform={`translate(${zoomTransform.tx}, ${zoomTransform.ty}) scale(${zoomTransform.scale})`}
                  style={{ transition: "transform 420ms cubic-bezier(0.22, 1, 0.36, 1)" }}
                >
                  {mapFeatures.map((feat) => {
                    const isSelected = Boolean(feat.alpha2 && feat.alpha2 === activeSelectionCode);
                    const isZoomedCurrent = Boolean(feat.alpha2 && previewCode && feat.alpha2 === previewCode);
                    const isHovered = Boolean(feat.alpha2 && feat.alpha2 === hoveredCode);

                    const fill = isSelected
                      ? "#2D5A4A"
                      : isHovered
                      ? "#D1D5DB"
                      : "#E5E7EB";

                    return (
                      <path
                        key={feat.key}
                        d={feat.pathD}
                        fill={fill}
                        stroke="#7AA05A"
                        strokeWidth={(isSelected ? 1.15 : 0.65) / zoomTransform.scale}
                        className={feat.alpha2 ? "cursor-pointer transition-colors duration-100" : "opacity-80"}
                        onMouseEnter={() => setHoveredCode(feat.alpha2)}
                        onMouseLeave={() => setHoveredCode(null)}
                        onClick={() => {
                          if (!feat.alpha2) return;
                          if (isZoomedCurrent) {
                            handleOpenHomepage();
                          } else {
                            handleSelectAndZoomCountry(feat.alpha2);
                          }
                        }}
                      >
                        <title>
                          {feat.alpha2 ? `${feat.name} (${feat.alpha2})` : feat.name}
                        </title>
                      </path>
                    );
                  })}

                  {/* Selected Country Geographic Flag Overlay */}
                  {previewCountry && zoomTransform.focus && (
                    <g
                      transform={`translate(${zoomTransform.focus.centroid[0]}, ${zoomTransform.focus.centroid[1]}) scale(${1 / zoomTransform.scale})`}
                      role="button"
                      tabIndex={0}
                      aria-label={`Continue to DR.MEDEX homepage with ${previewCountry.name} selected`}
                      className="cursor-pointer group"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenHomepage();
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          e.stopPropagation();
                          handleOpenHomepage();
                        }
                      }}
                    >
                      <circle
                        cx={0}
                        cy={0}
                        r={24}
                        fill="#FFFFFF"
                        stroke="#7AA05A"
                        strokeWidth={2}
                        style={{ filter: "drop-shadow(0 4px 10px rgba(45, 90, 74, 0.25))" }}
                      />
                      <text
                        x={0}
                        y={2}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize={24}
                        style={{ pointerEvents: "none", userSelect: "none" }}
                      >
                        {previewCountry.flag}
                      </text>
                      <title>{`Tap to open homepage with ${previewCountry.name} (${previewCountry.currency})`}</title>
                    </g>
                  )}
                </g>
              </svg>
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

            <div className="flex-1 overflow-y-auto p-2.5 space-y-1 [scrollbar-color:#7AA05A_#F3F4F6] [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-[#F3F4F6] [&::-webkit-scrollbar-thumb]:bg-[#7AA05A] [&::-webkit-scrollbar-thumb]:rounded-full">
              {filteredCountries.length === 0 ? (
                <p className="text-xs text-neutral-500 text-center py-8">
                  No matching countries found.
                </p>
              ) : (
                filteredCountries.map((c) => {
                  const isSelected = c.code === activeSelectionCode;
                  return (
                    <button
                      key={c.code}
                      type="button"
                      onClick={() => handleSelectAndZoomCountry(c.code)}
                      onMouseEnter={() => setHoveredCode(c.code)}
                      onMouseLeave={() => setHoveredCode(null)}
                      className={`w-full px-3 py-2 rounded-xl flex items-center justify-between text-left transition-colors cursor-pointer ${
                        isSelected
                          ? "bg-[#EAF5EF] border border-[#7AA05A]/50 text-[#2D5A4A]"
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
                      {isSelected && (
                        <Check size={15} className="text-[#2D5A4A] shrink-0" />
                      )}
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
