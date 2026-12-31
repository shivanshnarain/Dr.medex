import React, { useEffect, useState } from "react";
import { useLocation, Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";

interface PolicyContent {
  title: string;
  subtitle: string;
  lastUpdated: string;
  sections: { heading: string; body: string }[];
}

interface PublishedPolicyOverride {
  slug: string;
  title: string;
  subtitle: string;
  content: string;
  status: string;
  updatedAt?: string | null;
}

export const PolicyPage: React.FC = () => {
  const location = useLocation();
  const path = location.pathname;
  const [publishedOverrides, setPublishedOverrides] = useState<PublishedPolicyOverride[]>([]);

  useEffect(() => {
    let mounted = true;
    fetch("/api/policies/pages")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (mounted && d?.success && Array.isArray(d.pages)) {
          setPublishedOverrides(d.pages);
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  let policy: PolicyContent = {
    title: "Privacy & Data Protection Policy",
    subtitle: "Compliance with GDPR, HIPAA, and International Patient Confidentiality Protocols",
    lastUpdated: "January 2026",
    sections: [
      {
        heading: "1. Scope of Privacy Protocol",
        body: "DR.MEDEX Global Systems Ltd respects practitioner and healthcare institutional privacy. This policy outlines how commercial transaction data, facility delivery credentials, and communication logs are handled under international security standards."
      },
      {
        heading: "2. Information Collection & Usage",
        body: "We collect institution names, hospital delivery addresses, verified business email addresses, and phone contacts strictly for order fulfillment, proforma invoice generation, and air freight logistics clearance. We do not sell or monetize client medical datasets."
      },
      {
        heading: "3. 256-Bit SSL Encryption",
        body: "All financial transactions and tender submissions are safeguarded using 256-bit SSL encryption. Payment gateway integrations adhere to PCI-DSS Level 1 compliance."
      }
    ]
  };

  let matchedSlug = "privacy-policy";
  if (path.includes("terms")) {
    matchedSlug = "terms-conditions";
    policy = {
      title: "Terms & Conditions of Commercial Sale",
      subtitle: "Standard International Terms for Medical Technology Procurement",
      lastUpdated: "January 2026",
      sections: [
        {
          heading: "1. Acceptance of Medical Purchase",
          body: "By ordering equipment or issuing purchase orders to DR.MEDEX, the buyer acknowledges they are a licensed healthcare facility, medical distributor, or registered medical practitioner authorized to operate clinical electrical equipment."
        },
        {
          heading: "2. Export Compliance & Incoterms",
          body: "Shipments are provided under standard Incoterms (typically CIF / CIP or FOB as detailed in the commercial proforma invoice). The buyer is responsible for national import registrations, local tariffs, and medical device regulatory permits in the destination country unless DDP terms are explicitly contracted."
        },
        {
          heading: "3. Governing Law",
          body: "Commercial contracts and transactions are governed under international commercial arbitration protocols."
        }
      ]
    };
  } else if (path.includes("shipping")) {
    matchedSlug = "shipping-policy";
    policy = {
      title: "International Air Freight & Shipping Policy",
      subtitle: "Export Packaging Standards, Air Freight Lead Times & Customs Documentation",
      lastUpdated: "January 2026",
      sections: [
        {
          heading: "1. Reinforced Export Crating",
          body: "All operating theatre lights, electrosurgical generators, and surgical tables are packaged inside heat-treated ISPM-15 compliant export wooden crates with high-density foam shock mitigation to prevent optical and mechanical misalignment during air transport."
        },
        {
          heading: "2. Carrier Networks & Tracking",
          body: "International consignments are routed via international air express and cargo networks. Air Waybill (AWB) tracking credentials are transmitted electronically upon flight dispatch."
        },
        {
          heading: "3. Transit Lead Times",
          body: "Average air express transit is 2–5 business days to North America, Europe, the Middle East, and South Asia, depending on customs clearance."
        }
      ]
    };
  } else if (path.includes("warranty")) {
    matchedSlug = "warranty-policy";
    policy = {
      title: "OEM Warranty & Replacement Policy",
      subtitle: "Comprehensive Manufacturer Coverage for Clinical Instruments",
      lastUpdated: "January 2026",
      sections: [
        {
          heading: "1. Scope of Coverage",
          body: "DR.MEDEX provides OEM warranty coverage on LED modules, structural articulation arms, generator circuit boards, and table hydraulic pumps against manufacturing defects as specified per unit documentation."
        },
        {
          heading: "2. Spare Parts Dispatch",
          body: "In the event of a component failure, replacement modules and sterile accessories are prioritized for air express dispatch to minimize operating theatre downtime."
        },
        {
          heading: "3. Returns & Inspection Protocol",
          body: "Clinical units eligible for return must be reported within 14 calendar days of delivery in original export crating. Returned units undergo inspection before credit release."
        }
      ]
    };
  } else if (path.includes("payment")) {
    matchedSlug = "payment-policy";
    policy = {
      title: "International Payment & Wire Policy",
      subtitle: "Payment Gateways, Currency Conversion & Remittance Guidelines",
      lastUpdated: "January 2026",
      sections: [
        {
          heading: "1. Multi-Currency Settlement",
          body: "Catalog prices are converted dynamically to your local currency at verified rates. At checkout, the active exchange rate is snapshotted into your invoice record."
        },
        {
          heading: "2. Accepted Payment Instruments",
          body: "We accept Visa, Mastercard, American Express via international secure checkout, PayPal Commerce, and Razorpay (India domestic INR / UPI)."
        }
      ]
    };
  } else if (path.includes("cookie")) {
    matchedSlug = "cookie-policy";
    policy = {
      title: "Cookie & Session Compliance Policy",
      subtitle: "Essential Storefront Cart, Currency & Authentication Storage",
      lastUpdated: "January 2026",
      sections: [
        {
          heading: "1. Essential Functional Storage",
          body: "We store local currency selection, active shopping cart state, and authenticated session tokens strictly for core e-commerce operation."
        }
      ]
    };
  }

  // Apply live published CMS overrides from Website Content without inventing content
  const override = publishedOverrides.find((o) => o.slug === matchedSlug && o.status === "published");
  if (override) {
    if (override.title?.trim()) policy.title = override.title.trim();
    if (override.subtitle?.trim()) policy.subtitle = override.subtitle.trim();
    if (override.updatedAt) {
      const d = new Date(override.updatedAt);
      if (!Number.isNaN(d.getTime())) policy.lastUpdated = d.toLocaleDateString("en-US", { month: "long", year: "numeric" });
    }
    if (override.content && override.content.trim()) {
      const paragraphs = override.content
        .trim()
        .split(/\n{2,}/)
        .map((p) => p.trim())
        .filter(Boolean);
      if (paragraphs.length > 0) {
        policy.sections = paragraphs.map((p, i) => ({
          heading: paragraphs.length > 1 ? `Section ${i + 1}` : "Policy Statement",
          body: p
        }));
      }
    }
  }

  return (
    <div className="w-full bg-[#FAFAFA] min-h-screen py-10 sm:py-16">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 space-y-8">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs font-bold text-neutral-500 hover:text-[#111111] transition-colors"
        >
          <ArrowLeft size={14} />
          <span>Back to Home</span>
        </Link>

        <div className="bg-white rounded-xl border border-[#EAEAEA] p-8 sm:p-12 shadow-2xs space-y-8">
          <div className="space-y-2 border-b border-[#EAEAEA] pb-6">
            <span className="text-3xs font-extrabold uppercase tracking-wider text-[#1F7A4D]">
              Legal &amp; Compliance Framework
            </span>
            <h1 className="text-2xl sm:text-3.5xl font-black text-[#111111] tracking-tight">
              {policy.title}
            </h1>
            <p className="text-xs sm:text-sm text-neutral-500">{policy.subtitle}</p>
            <div className="text-3xs text-neutral-400 pt-1">Effective Date: {policy.lastUpdated}</div>
          </div>

          <div className="space-y-6 text-xs sm:text-sm text-neutral-700 leading-relaxed">
            {policy.sections.map((sec, idx) => (
              <div key={idx} className="space-y-2">
                <h3 className="text-sm sm:text-base font-bold text-[#111111]">{sec.heading}</h3>
                <p className="text-neutral-600 leading-relaxed">{sec.body}</p>
              </div>
            ))}
          </div>

          <div className="pt-6 border-t border-[#EAEAEA] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-neutral-500">
            <span>Questions regarding compliance? Email: support@drmedex.com</span>
            <a href="mailto:support@drmedex.com" className="font-bold text-[#111111] hover:text-[#1F7A4D] hover:underline transition-colors">
              Email Support Desk →
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};
