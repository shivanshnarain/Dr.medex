import React from "react";
import { ShieldCheck, AlertTriangle, ExternalLink } from "lucide-react";
import { useAuth } from "../context/AuthContext";

export const AuthMaintenanceBanner: React.FC = () => {
  const { maintenanceBanner } = useAuth();

  if (!maintenanceBanner || !maintenanceBanner.active) {
    return null;
  }

  const isFailure = maintenanceBanner.severity === "error" || maintenanceBanner.severity === "warning";
  const contactHref =
    maintenanceBanner.supportUrl ||
    `mailto:${maintenanceBanner.supportEmail || "sales@drmedex.com"}?subject=DR.MEDEX%20Authentication%20Support`;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`mb-5 rounded-2xl border p-4 text-xs shadow-2xs ${
        isFailure
          ? "bg-amber-50 border-amber-300 text-amber-950"
          : "bg-[#F4F8F2] border-[#7AA05A]/40 text-[#1F4034]"
      }`}
    >
      <div className="flex items-start gap-3">
        {isFailure ? (
          <AlertTriangle size={18} className="shrink-0 mt-0.5 text-amber-700" />
        ) : (
          <ShieldCheck size={18} className="shrink-0 mt-0.5 text-[#2D5A4A]" />
        )}
        <div className="flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-bold text-xs">{maintenanceBanner.title}</p>
            <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded-full bg-white/80 border border-current/15">
              Provider: {maintenanceBanner.provider === "firebase" ? "Firebase Auth" : "Supabase Auth"}
            </span>
          </div>
          <p className="leading-relaxed opacity-90">{maintenanceBanner.message}</p>
          <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] opacity-80">
            <span>Target Cutover: 20 Nov 2027 (00:00 IST)</span>
            <a
              href={contactHref}
              target={contactHref.startsWith("http") ? "_blank" : undefined}
              rel={contactHref.startsWith("http") ? "noopener noreferrer" : undefined}
              className="inline-flex items-center gap-1 font-bold underline hover:opacity-100"
            >
              <span>Contact Developer</span>
              <ExternalLink size={11} />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};
