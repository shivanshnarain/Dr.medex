import React, { useState, useEffect } from "react";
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

type FooterSectionId = "equipment" | "network" | "procurement" | "policies";

const CANONICAL_EQUIPMENT_ITEMS: Array<{ name: string; slug: string }> = [
  { name: "Physiotherapy Machines", slug: "physiotherapy" },
  { name: "Electrosurgical Units", slug: "electrosurgical-units" },
  { name: "Cryosurgical Equipment", slug: "cryo-surgical" },
  { name: "OT / Surgical Lights", slug: "ot-lights" },
  { name: "Examination & OT Tables", slug: "examination-ot-tables" },
  { name: "Obstetrics & Gynaecology", slug: "obstetrics-and-gynaecology" },
  { name: "General Medical Equipment", slug: "medical-equipment" }
];

const FEATURED_COUNTRY_LIST: Array<{ code: string; name: string; flag: string }> = [
  { code: "IN", name: "India", flag: "🇮🇳" },
  { code: "US", name: "United States", flag: "🇺🇸" },
  { code: "GB", name: "United Kingdom", flag: "🇬🇧" },
  { code: "CA", name: "Canada", flag: "🇨🇦" },
  { code: "AU", name: "Australia", flag: "🇦🇺" },
  { code: "AE", name: "United Arab Emirates", flag: "🇦🇪" }
];

const REQUIRED_FOOTER_DESCRIPTION =
  "DR.MEDEX delivers medical equipment and healthcare technology to support hospitals, clinics, rehabilitation centres, and healthcare professionals worldwide. Our portfolio spans physiotherapy and rehabilitation systems, electrosurgical equipment, surgical and operating-room solutions, cryosurgical devices, and essential medical equipment. We are committed to reliable products, clear technical information, and responsive support, helping healthcare professionals make informed procurement decisions and access dependable equipment for their clinical needs.";

const LEGACY_DEFAULT_DESCRIPTION_PREFIX =
  "DR.MEDEX supplies medical equipment and healthcare technology designed to support hospitals";

export const Footer: React.FC = () => {
  const { pathname } = useLocation();
  const isHomeRoute = pathname === "/";
  const { settings } = useCompanySettings();
  const { countries } = useCurrency();

  const [footerCategories, setFooterCategories] = useState<Category[]>([]);
  const [isWorldMapOpen, setIsWorldMapOpen] = useState<boolean>(false);

  useEffect(() => {
    let isCancelled = false;

    const loadCategories = async () => {
      try {
        const res = await fetch("/api/categories?includeEmpty=true");
        if (res.ok && !isCancelled) {
          const data = await res.json();
          if (data?.success && Array.isArray(data.categories) && !isCancelled) {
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
        // Fallback canonical equipment items remain available
      }
    };

    void loadCategories();
    const handleCatSync = () => {
      void loadCategories();
    };
    window.addEventListener("drmedex_catalogue_updated", handleCatSync);
    return () => {
      isCancelled = true;
      window.removeEventListener("drmedex_catalogue_updated", handleCatSync);
    };
  }, []);

  const equipmentItems = CANONICAL_EQUIPMENT_ITEMS.map((item) => {
    const matched = footerCategories.find(
      (cat) =>
        cat.slug === item.slug ||
        cat.id === item.slug ||
        cat.name.trim().toLowerCase() === item.name.toLowerCase()
    );
    return {
      name: item.name,
      slug: matched?.slug || item.slug
    };
  });

  const featuredCountries = FEATURED_COUNTRY_LIST.map((item) => {
    const live = countries.find((c) => c.code.toUpperCase() === item.code);
    return {
      code: item.code,
      name: item.name,
      flag: live?.flag || item.flag
    };
  });

  const formattedAddress = [
    settings.addressLine,
    settings.city,
    [settings.stateRegion, settings.postalCode].filter(Boolean).join(" "),
    settings.country
  ]
    .filter(Boolean)
    .join(", ");

  const footerDescription =
    settings.updatedAt &&
    settings.companyDescription &&
    !settings.companyDescription.startsWith(LEGACY_DEFAULT_DESCRIPTION_PREFIX)
      ? settings.companyDescription
      : REQUIRED_FOOTER_DESCRIPTION;

  const cleanTelHref = (tel: string) => `tel:${String(tel || "").replace(/[^\d+]/g, "")}`;

  const mapsDestination = formattedAddress
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(formattedAddress)}`
    : "";

  const footerLinkClass =
    "inline-flex items-center gap-1.5 py-0.5 text-[12px] sm:text-[13px] font-medium text-[#7AA05A] hover:text-[#2D5A4A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7AA05A] rounded-xs transition-colors leading-snug";

  const footerSections: Array<{
    id: FooterSectionId;
    title: string;
    content: React.ReactNode;
  }> = [
    {
      id: "equipment",
      title: "EQUIPMENT",
      content: (
        <ul className="space-y-2">
          {equipmentItems.map((item) => (
            <li key={item.slug}>
              <Link to={`/category/${item.slug}`} className={footerLinkClass}>
                {item.name}
              </Link>
            </li>
          ))}
        </ul>
      )
    },
    {
      id: "network",
      title: "WORLDWIDE NETWORK",
      content: (
        <ul className="space-y-2">
          {featuredCountries.map((country) => (
            <li key={country.code}>
              <Link to={`/country/${country.code.toLowerCase()}`} className={footerLinkClass}>
                <span aria-hidden="true">{country.flag}</span>
                <span>{country.name}</span>
              </Link>
            </li>
          ))}
          <li className="pt-0.5">
            <button
              type="button"
              onClick={() => setIsWorldMapOpen(true)}
              className="group animate-country-float inline-flex items-center gap-1.5 py-0.5 text-[12px] sm:text-[13px] font-semibold text-[#7AA05A] hover:text-[#2D5A4A] bg-transparent border-0 rounded-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7AA05A] transition-colors cursor-pointer text-left leading-snug"
            >
              <span>Select More Countries</span>
              <ArrowRight
                size={14}
                className="shrink-0 transition-transform duration-200 group-hover:translate-x-1"
                aria-hidden="true"
              />
            </button>
          </li>
        </ul>
      )
    },
    {
      id: "procurement",
      title: "HOSPITAL PROCUREMENT",
      content: (
        <ul className="space-y-2">
          <li>
            <Link to="/track-order" className={footerLinkClass}>
              Track Air Freight Shipment
            </Link>
          </li>
          <li>
            <Link to="/about" className={footerLinkClass}>
              OEM Capabilities &amp; Quality Control
            </Link>
          </li>
          <li>
            <Link to="/blog" className={footerLinkClass}>
              Clinical &amp; Equipment Guides
            </Link>
          </li>
        </ul>
      )
    },
    {
      id: "policies",
      title: "POLICIES & COMPLIANCE",
      content: (
        <ul className="space-y-2">
          <li>
            <Link to="/privacy-policy" className={footerLinkClass}>
              Privacy Policy
            </Link>
          </li>
          <li>
            <Link to="/shipping-policy" className={footerLinkClass}>
              Shipping &amp; Export Policy
            </Link>
          </li>
          <li>
            <Link to="/payment-policy" className={footerLinkClass}>
              Payment &amp; Wire Terms
            </Link>
          </li>
          <li>
            <Link to="/terms-conditions" className={footerLinkClass}>
              Terms &amp; Conditions
            </Link>
          </li>
          <li>
            <Link to="/warranty-policy" className={footerLinkClass}>
              Warranty &amp; Return Policy
            </Link>
          </li>
          <li>
            <Link to="/cookie-policy" className={footerLinkClass}>
              Cookie Policy
            </Link>
          </li>
          <li>
            <Link to="/account/signin?redirect=/admin" className={footerLinkClass}>
              Staff Portal
            </Link>
          </li>
        </ul>
      )
    }
  ];

  return (
    <footer className="bg-white text-neutral-800 border-t border-neutral-200">
      {/* Top Quality & Global Trust Banner — rendered on non-home routes; HomePage places it above blogs & footer */}
      {!isHomeRoute && <ServiceBenefitsBanner />}

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-10 pb-8 sm:pt-12 sm:pb-10 lg:pt-14 lg:pb-10">
        {/* SECTION 1: Full-Width DR.MEDEX Branding & Company Description */}
        <div className="space-y-4 sm:space-y-5">
          <div>
            <Link
              to="/"
              className="inline-flex flex-col leading-none select-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#7AA05A] rounded-xs"
            >
              {settings.logoUrl ? (
                <img
                  src={settings.logoUrl}
                  alt={settings.companyName || "DR.MEDEX"}
                  className="h-9 w-auto object-contain mb-1.5"
                />
              ) : /^dr\.?\s*medex$/i.test(settings.companyName || "DR.MEDEX") ? (
                <div className="flex items-baseline tracking-tight font-black text-2xl sm:text-[28px]">
                  <span className="text-[#2D5A4A]">DR.</span>
                  <span className="text-[#7AA05A] tracking-wide">MEDEX</span>
                </div>
              ) : (
                <div className="text-2xl sm:text-[28px] font-black tracking-tight text-[#2D5A4A]">
                  {settings.companyName}
                </div>
              )}
              <span className="text-[10px] font-bold tracking-[0.2em] uppercase mt-1.5 text-neutral-500">
                {settings.companyTagline}
              </span>
            </Link>
          </div>

          <p className="w-full text-[13.5px] sm:text-sm text-neutral-600 leading-[1.7] font-normal">
            {footerDescription}
          </p>
        </div>

        {/* SECTION 2: Full-Width Horizontal Contact Row (Location | Phone | Email) */}
        <div className="mt-7 sm:mt-8 py-5 sm:py-6 border-y border-neutral-200 grid grid-cols-1 md:grid-cols-3 gap-5 md:gap-0 md:divide-x md:divide-neutral-200">
          {/* LOCATION */}
          <div className="md:pr-6 flex items-start gap-3 min-w-0">
            <span className="w-8 h-8 rounded-full bg-[#F4F7F2] border border-[#E2ECD9] flex items-center justify-center shrink-0 mt-0.5">
              <MapPin size={15} className="text-[#7AA05A]" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-500 mb-1">
                Location
              </div>
              {mapsDestination ? (
                <a
                  href={mapsDestination}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs sm:text-[13px] text-neutral-800 hover:text-[#2D5A4A] transition-colors leading-snug inline-block focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7AA05A] rounded-xs"
                >
                  {formattedAddress}
                </a>
              ) : (
                <span className="text-xs sm:text-[13px] text-neutral-800 leading-snug">
                  Global Medical Equipment Headquarters
                </span>
              )}
            </div>
          </div>

          {/* PHONE */}
          <div className="md:px-6 flex items-start gap-3 min-w-0">
            <span className="w-8 h-8 rounded-full bg-[#F4F7F2] border border-[#E2ECD9] flex items-center justify-center shrink-0 mt-0.5">
              <Phone size={15} className="text-[#7AA05A]" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-500 mb-1">
                Phone
              </div>
              <div className="text-xs sm:text-[13px] text-neutral-800 leading-snug flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                {settings.primaryHotline && (
                  <a
                    href={cleanTelHref(settings.primaryHotline)}
                    className="hover:text-[#2D5A4A] transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7AA05A] rounded-xs"
                  >
                    {settings.primaryHotline}
                  </a>
                )}
                {settings.primaryHotline && settings.secondaryHotline && (
                  <span className="text-neutral-300" aria-hidden="true">
                    /
                  </span>
                )}
                {settings.secondaryHotline && (
                  <a
                    href={cleanTelHref(settings.secondaryHotline)}
                    className="hover:text-[#2D5A4A] transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7AA05A] rounded-xs"
                  >
                    {settings.secondaryHotline}
                  </a>
                )}
              </div>
            </div>
          </div>

          {/* EMAIL */}
          <div className="md:pl-6 flex items-start gap-3 min-w-0">
            <span className="w-8 h-8 rounded-full bg-[#F4F7F2] border border-[#E2ECD9] flex items-center justify-center shrink-0 mt-0.5">
              <Mail size={15} className="text-[#7AA05A]" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-500 mb-1">
                Email
              </div>
              {settings.salesEmail && (
                <a
                  href={`mailto:${settings.salesEmail}`}
                  className="text-xs sm:text-[13px] text-neutral-800 hover:text-[#2D5A4A] transition-colors leading-snug inline-block break-all sm:break-normal focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7AA05A] rounded-xs"
                >
                  {settings.salesEmail}
                </a>
              )}
            </div>
          </div>
        </div>

        {/* SECTION 3: Permanent 4-Column Desktop Row / 2x2 Mobile Grid Directory */}
        <nav
          aria-label="Footer Directory"
          className="py-8 sm:py-9 border-b border-neutral-200 grid grid-cols-2 lg:grid-cols-4 gap-x-5 gap-y-8 lg:gap-x-0 lg:gap-y-0 lg:divide-x lg:divide-neutral-200 items-start"
        >
          {footerSections.map((section, idx) => (
            <div
              key={section.id}
              className={`min-w-0 flex flex-col justify-start ${
                idx === 0
                  ? "lg:pr-6"
                  : idx === 3
                  ? "lg:pl-6"
                  : "lg:px-6"
              }`}
            >
              <h3 className="text-[11px] sm:text-xs font-bold uppercase tracking-[0.1em] text-[#2D5A4A] leading-snug mb-3.5 sm:mb-4 break-words">
                {section.title}
              </h3>
              <div>{section.content}</div>
            </div>
          ))}
        </nav>

        {/* Regulatory & Copyright Notice */}
        <div className="pt-6 pb-5 text-center sm:text-left flex flex-col sm:flex-row items-center justify-between gap-2.5 text-[11px] text-neutral-500">
          <p>
            © 1998–2026 {settings.companyName || "DR.MEDEX"} Global Systems Ltd. All Rights Reserved. ISO 13485:2016 Quality Management Standards.
          </p>
          <p className="italic">
            Medical equipment is strictly intended for licensed healthcare professionals, clinics, and tertiary hospitals.
          </p>
        </div>

        {/* SECTION 4: Final Developer Credit */}
        <div className="pt-4 border-t border-neutral-200 text-center">
          <p className="text-xs text-[#7AA05A] font-medium tracking-wide">
            Developed by Shivansh Narain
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
