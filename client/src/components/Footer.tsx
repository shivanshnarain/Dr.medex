import React, { useState, useEffect, useCallback } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  Phone,
  Mail,
  MapPin,
  ShieldCheck,
  Globe,
  Award,
  Wrench,
  ArrowRight
} from "lucide-react";
import { useCompanySettings } from "../context/CompanySettingsContext";
import { useCurrency } from "../context/CurrencyContext";
import { Category } from "../types";
import { WorldMapCountryModal } from "./WorldMapCountryModal";

export const ServiceBenefitsBanner: React.FC = () => {
  const [isVisible, setIsVisible] = React.useState(false);
  const containerRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const node = containerRef.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      setIsVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setIsVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.15, rootMargin: "0px 0px -40px 0px" }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <section
      aria-label="DR.MEDEX Global Service Benefits"
      className="bg-white py-8 sm:py-10 lg:py-12 overflow-hidden"
    >
      <div className="max-w-[1400px] w-full mx-auto px-4 sm:px-6 lg:px-8">
        <div
          ref={containerRef}
          className="bg-[#2D5A4A] rounded-none overflow-hidden grid grid-cols-1 md:grid-cols-4 divide-y-2 md:divide-y-0 md:divide-x-2 divide-white"
        >
          <div
            className={`flex items-center gap-4 py-8 sm:py-9 lg:py-10 px-5 sm:px-6 lg:px-7 bg-[#2D5A4A] h-full w-full transition-all duration-500 ease-out motion-reduce:transform-none motion-reduce:transition-none motion-reduce:opacity-100 ${
              isVisible ? "opacity-100 translate-x-0" : "opacity-0 -translate-x-6 sm:-translate-x-10"
            }`}
          >
            <div className="w-12 h-12 rounded-full bg-white flex items-center justify-center shrink-0 shadow-xs">
              <Globe size={24} className="text-[#F4B400]" style={{ color: "#F4B400" }} />
            </div>
            <div className="flex-1 min-w-0">
              <h4 className="text-sm sm:text-[15px] font-bold text-white uppercase tracking-wider leading-snug">
                Worldwide Air Delivery
              </h4>
              <p className="text-xs text-white/95 mt-1.5 leading-relaxed">
                Secure, export-ready packaging and international shipping support for medical equipment orders worldwide.
              </p>
            </div>
          </div>

          <div
            className={`flex items-center gap-4 py-8 sm:py-9 lg:py-10 px-5 sm:px-6 lg:px-7 bg-[#2D5A4A] h-full w-full transition-all duration-500 ease-out motion-reduce:transform-none motion-reduce:transition-none motion-reduce:opacity-100 ${
              isVisible ? "opacity-100 translate-x-0" : "opacity-0 translate-x-6 sm:translate-x-10"
            }`}
          >
            <div className="w-12 h-12 rounded-full bg-white flex items-center justify-center shrink-0 shadow-xs">
              <ShieldCheck size={24} className="text-[#F4B400]" style={{ color: "#F4B400" }} />
            </div>
            <div className="flex-1 min-w-0">
              <h4 className="text-sm sm:text-[15px] font-bold text-white uppercase tracking-wider leading-snug">
                Certified Medical Quality
              </h4>
              <p className="text-xs text-white/95 mt-1.5 leading-relaxed">
                Quality-focused medical equipment manufactured and supplied with attention to applicable medical-device standards.
              </p>
            </div>
          </div>

          <div
            className={`flex items-center gap-4 py-8 sm:py-9 lg:py-10 px-5 sm:px-6 lg:px-7 bg-[#2D5A4A] h-full w-full transition-all duration-500 ease-out motion-reduce:transform-none motion-reduce:transition-none motion-reduce:opacity-100 ${
              isVisible ? "opacity-100 translate-x-0" : "opacity-0 -translate-x-6 sm:-translate-x-10"
            }`}
          >
            <div className="w-12 h-12 rounded-full bg-white flex items-center justify-center shrink-0 shadow-xs">
              <Award size={24} className="text-[#F4B400]" style={{ color: "#F4B400" }} />
            </div>
            <div className="flex-1 min-w-0">
              <h4 className="text-sm sm:text-[15px] font-bold text-white uppercase tracking-wider leading-snug">
                5-Year OEM Warranty
              </h4>
              <p className="text-xs text-white/95 mt-1.5 leading-relaxed">
                Up to 5-year OEM warranty on eligible products, subject to the manufacturer’s warranty terms.
              </p>
            </div>
          </div>

          <div
            className={`flex items-center gap-4 py-8 sm:py-9 lg:py-10 px-5 sm:px-6 lg:px-7 bg-[#2D5A4A] h-full w-full transition-all duration-500 ease-out motion-reduce:transform-none motion-reduce:transition-none motion-reduce:opacity-100 ${
              isVisible ? "opacity-100 translate-x-0" : "opacity-0 translate-x-6 sm:translate-x-10"
            }`}
          >
            <div className="w-12 h-12 rounded-full bg-white flex items-center justify-center shrink-0 shadow-xs">
              <Wrench size={24} className="text-[#F4B400]" style={{ color: "#F4B400" }} />
            </div>
            <div className="flex-1 min-w-0">
              <h4 className="text-sm sm:text-[15px] font-bold text-white uppercase tracking-wider leading-snug">
                Engineering &amp; Technical Support
              </h4>
              <p className="text-xs text-white/95 mt-1.5 leading-relaxed">
                Technical assistance, equipment guidance and after-sales support for hospitals, clinics and healthcare professionals.
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};

export const Footer: React.FC = () => {
  const { pathname } = useLocation();
  const isHomeRoute = pathname === "/";
  const { settings } = useCompanySettings();
  const { countries } = useCurrency();

  const [footerCategories, setFooterCategories] = useState<Category[]>([]);
  const [isLoadingCategories, setIsLoadingCategories] = useState<boolean>(true);
  const [isWorldMapOpen, setIsWorldMapOpen] = useState<boolean>(false);

  const loadDynamicCategories = useCallback(async () => {
    try {
      const res = await fetch("/api/categories?includeEmpty=true");
      if (res.ok) {
        const data = await res.json();
        if (data?.success && Array.isArray(data.categories)) {
          const activeSorted = [...data.categories]
            .filter((c: Category) => c && c.status !== "INACTIVE" && c.active !== false)
            .sort((a: Category, b: Category) => (a.displayOrder ?? a.order ?? 999) - (b.displayOrder ?? b.order ?? 999));

          const deduped: Category[] = [];
          const seen = new Set<string>();
          for (const cat of activeSorted) {
            const key = String(cat.slug || cat.id || cat.name || "").trim().toLowerCase();
            if (!key || seen.has(key)) continue;
            seen.add(key);
            deduped.push(cat);
          }
          setFooterCategories(deduped);
        }
      }
    } catch {
      // Preserve loaded categories safely
    } finally {
      setIsLoadingCategories(false);
    }
  }, []);

  useEffect(() => {
    loadDynamicCategories();
    const handleCatSync = () => {
      loadDynamicCategories();
    };
    window.addEventListener("drmedex_catalogue_updated", handleCatSync);
    return () => window.removeEventListener("drmedex_catalogue_updated", handleCatSync);
  }, [loadDynamicCategories]);

  const formattedAddress = [
    settings.addressLine,
    settings.city,
    [settings.stateRegion, settings.postalCode].filter(Boolean).join(" "),
    settings.country
  ]
    .filter(Boolean)
    .join(", ");

  const cleanTelHref = (tel: string) => `tel:${String(tel || "").replace(/[^\d+]/g, "")}`;

  // Featured sovereign markets displayed cleanly from configured countries list
  const featuredCountries = countries.slice(0, 6);

  return (
    <footer className="bg-white text-neutral-800 border-t border-neutral-200">
      {/* Top Quality & Global Trust Banner — rendered on non-home routes; HomePage places it above blogs & footer */}
      {!isHomeRoute && <ServiceBenefitsBanner />}

      {/* Main Two-Column Footer */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 lg:py-16">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-10 lg:gap-16">
          {/* LEFT COLUMN */}
          <div className="space-y-8">
            {/* 1. Company Display Name & Tagline */}
            <div>
              <Link to="/" className="inline-flex flex-col leading-none select-none">
                {settings.logoUrl ? (
                  <img
                    src={settings.logoUrl}
                    alt={settings.companyName || "DR.MEDEX"}
                    className="h-9 w-auto object-contain mb-1"
                  />
                ) : /^dr\.?\s*medex$/i.test(settings.companyName || "DR.MEDEX") ? (
                  <div className="flex items-baseline tracking-tight font-black text-2xl sm:text-3xl">
                    <span className="text-[#2D5A4A]">DR.</span>
                    <span className="text-[#7AA05A] tracking-wide">MEDEX</span>
                  </div>
                ) : (
                  <div className="text-2xl sm:text-3xl font-black tracking-tight text-[#2D5A4A]">
                    {settings.companyName}
                  </div>
                )}
                <span className="text-[9px] font-bold tracking-[0.18em] uppercase mt-1 text-neutral-500 whitespace-nowrap">
                  {settings.companyTagline}
                </span>
              </Link>
            </div>

            {/* 2. Editable Company Description */}
            <p className="text-xs text-neutral-600 leading-relaxed max-w-xl">
              {settings.companyDescription}
            </p>

            {/* 3. Shared Admin-Editable Contact Details */}
            <div className="space-y-2.5 text-xs text-neutral-700">
              {formattedAddress && (
                <div className="flex items-center gap-3">
                  <MapPin size={15} className="text-[#2D5A4A] shrink-0" />
                  <span>Global HQ: {formattedAddress}</span>
                </div>
              )}
              {(settings.primaryHotline || settings.secondaryHotline) && (
                <div className="flex items-center gap-3">
                  <Phone size={15} className="text-[#2D5A4A] shrink-0" />
                  <span className="flex flex-wrap items-center gap-1">
                    <span>Hotline:</span>
                    {settings.primaryHotline && (
                      <a
                        href={cleanTelHref(settings.primaryHotline)}
                        className="hover:text-[#2D5A4A] transition-colors"
                      >
                        {settings.primaryHotline}
                      </a>
                    )}
                    {settings.primaryHotline && settings.secondaryHotline && <span>/</span>}
                    {settings.secondaryHotline && (
                      <a
                        href={cleanTelHref(settings.secondaryHotline)}
                        className="hover:text-[#2D5A4A] transition-colors"
                      >
                        {settings.secondaryHotline}
                      </a>
                    )}
                  </span>
                </div>
              )}
              {settings.salesEmail && (
                <div className="flex items-center gap-3">
                  <Mail size={15} className="text-[#2D5A4A] shrink-0" />
                  <span>
                    Sales:{" "}
                    <a
                      href={`mailto:${settings.salesEmail}`}
                      className="hover:text-[#2D5A4A] transition-colors"
                    >
                      {settings.salesEmail}
                    </a>
                  </span>
                </div>
              )}
            </div>

            {/* 4. DYNAMIC EQUIPMENT CATEGORIES */}
            <div>
              <h4 className="text-xs font-bold text-[#2D5A4A] uppercase tracking-wider mb-4 border-l-2 border-[#2D5A4A] pl-2.5">
                EQUIPMENT
              </h4>
              {isLoadingCategories && footerCategories.length === 0 ? (
                <p className="text-xs text-neutral-400">Loading active equipment categories...</p>
              ) : footerCategories.length === 0 ? (
                <p className="text-xs text-neutral-400">No active equipment categories published.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-neutral-700">
                  {footerCategories.map((cat) => (
                    <Link
                      key={cat.id || cat.slug}
                      to={`/category/${cat.slug}`}
                      className="hover:text-[#2D5A4A] transition-colors py-0.5 truncate"
                    >
                      {cat.name}
                    </Link>
                  ))}
                </div>
              )}
            </div>

            {/* 5. WORLDWIDE NETWORK + Interactive World Map Trigger */}
            <div>
              <h4 className="text-xs font-bold text-[#2D5A4A] uppercase tracking-wider mb-4 border-l-2 border-[#2D5A4A] pl-2.5">
                WORLDWIDE NETWORK
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-neutral-700">
                {featuredCountries.map((country) => (
                  <Link
                    key={country.code}
                    to={`/country/${country.code.toLowerCase()}`}
                    className="hover:text-[#2D5A4A] transition-colors flex items-center gap-2 py-0.5"
                  >
                    <span>{country.flag}</span>
                    <span>{country.name}</span>
                  </Link>
                ))}
              </div>

              <div className="mt-4">
                <button
                  type="button"
                  onClick={() => setIsWorldMapOpen(true)}
                  className="group animate-country-float inline-flex items-center gap-2 py-1 text-sm font-bold text-neutral-900 hover:text-[#2D5A4A] bg-transparent border-0 rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-neutral-400 transition-colors cursor-pointer"
                >
                  <span>Select Country</span>
                  <ArrowRight
                    size={16}
                    className="shrink-0 transition-transform duration-200 group-hover:translate-x-1"
                    aria-hidden="true"
                  />
                </button>
              </div>
            </div>
          </div>

          {/* RIGHT COLUMN */}
          <div className="space-y-8 lg:pl-6">
            {/* 1. HOSPITAL PROCUREMENT */}
            <div>
              <h4 className="text-xs font-bold text-[#2D5A4A] uppercase tracking-wider mb-4 border-l-2 border-[#2D5A4A] pl-2.5">
                HOSPITAL PROCUREMENT
              </h4>
              <ul className="space-y-2.5 text-xs text-neutral-700">
                <li>
                  <Link to="/track-order" className="hover:text-[#2D5A4A] transition-colors">
                    Track Air Freight Shipment
                  </Link>
                </li>
                <li>
                  <Link to="/about" className="hover:text-[#2D5A4A] transition-colors">
                    OEM Capabilities &amp; Quality Control
                  </Link>
                </li>
                <li>
                  <Link to="/blog" className="hover:text-[#2D5A4A] transition-colors">
                    Clinical &amp; Equipment Guides
                  </Link>
                </li>
                {settings.supportEmail && (
                  <li>
                    <a
                      href={`mailto:${settings.supportEmail}`}
                      className="hover:text-[#2D5A4A] transition-colors"
                    >
                      Bio-Medical Support ({settings.supportEmail})
                    </a>
                  </li>
                )}
              </ul>
            </div>

            {/* 2. Legal, Policy & Compliance Links */}
            <div className="pt-4 border-t border-neutral-200">
              <h4 className="text-xs font-bold text-[#2D5A4A] uppercase tracking-wider mb-4 border-l-2 border-[#2D5A4A] pl-2.5">
                POLICIES &amp; COMPLIANCE
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-neutral-600">
                <Link to="/privacy-policy" className="hover:text-[#2D5A4A] transition-colors py-0.5">
                  Privacy Policy
                </Link>
                <Link to="/terms-conditions" className="hover:text-[#2D5A4A] transition-colors py-0.5">
                  Terms &amp; Conditions
                </Link>
                <Link to="/shipping-policy" className="hover:text-[#2D5A4A] transition-colors py-0.5">
                  Shipping &amp; Export Policy
                </Link>
                <Link to="/warranty-policy" className="hover:text-[#2D5A4A] transition-colors py-0.5">
                  Warranty &amp; Return Policy
                </Link>
                <Link to="/payment-policy" className="hover:text-[#2D5A4A] transition-colors py-0.5">
                  Payment &amp; Wire Terms
                </Link>
                <Link to="/cookie-policy" className="hover:text-[#2D5A4A] transition-colors py-0.5">
                  Cookie Policy
                </Link>
                <Link to="/account/signin?redirect=/admin" className="text-neutral-500 hover:text-[#2D5A4A] transition-colors py-0.5">
                  Staff Portal
                </Link>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Disclaimer & Copyright */}
        <div className="mt-12 pt-6 border-t border-neutral-200 text-center sm:text-left flex flex-col sm:flex-row items-center justify-between gap-3 text-3xs text-neutral-500">
          <p>
            © 1998–2026 {settings.companyName || "DR.MEDEX"} Global Systems Ltd. All Rights Reserved. Manufactured in compliance with ISO 13485:2016 quality management standards.
          </p>
          <p className="italic">
            Medical equipment is strictly intended for licensed healthcare professionals, clinics, and tertiary hospitals.
          </p>
        </div>
      </div>

      {/* Interactive World Map & Global Market Selector Modal */}
      <WorldMapCountryModal
        isOpen={isWorldMapOpen}
        onClose={() => setIsWorldMapOpen(false)}
      />
    </footer>
  );
};
