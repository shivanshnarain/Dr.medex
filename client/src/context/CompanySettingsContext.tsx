import React, { createContext, useContext, useState, useEffect, useCallback } from "react";

export interface CompanySettings {
  companyName: string;
  companyTagline: string;
  companyDescription: string;
  logoUrl?: string;
  addressLine: string;
  city: string;
  stateRegion: string;
  postalCode: string;
  country: string;
  primaryHotline: string;
  secondaryHotline: string;
  salesEmail: string;
  supportEmail: string;
  updatedAt?: string | null;
  updatedBy?: string | null;
}

export const DEFAULT_COMPANY_SETTINGS: CompanySettings = {
  companyName: "DR.MEDEX",
  companyTagline: "ADVANCING HEALTHCARE GLOBALLY",
  companyDescription:
    "DR.MEDEX supplies medical equipment and healthcare technology designed to support hospitals, clinics and healthcare professionals. Our product range covers electrosurgical systems, surgical equipment, operating theatre solutions, physiotherapy devices and other essential clinical equipment. We focus on dependable products, practical technical guidance and responsive customer support to help healthcare facilities make informed equipment decisions.",
  logoUrl: "",
  addressLine: "45 Healthcare Innovation Way",
  city: "Boston",
  stateRegion: "MA",
  postalCode: "02115",
  country: "USA",
  primaryHotline: "+1 (800) 849-2041",
  secondaryHotline: "+91 98110 49200",
  salesEmail: "sales@drmedex.com",
  supportEmail: "support@drmedex.com",
  updatedAt: null,
  updatedBy: null
};

interface CompanySettingsContextType {
  settings: CompanySettings;
  isLoading: boolean;
  refreshCompanySettings: () => Promise<void>;
  setLocalCompanySettings: (next: CompanySettings) => void;
}

const CompanySettingsContext = createContext<CompanySettingsContextType>({
  settings: DEFAULT_COMPANY_SETTINGS,
  isLoading: false,
  refreshCompanySettings: async () => {},
  setLocalCompanySettings: () => {}
});

export const CompanySettingsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [settings, setSettings] = useState<CompanySettings>(DEFAULT_COMPANY_SETTINGS);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const refreshCompanySettings = useCallback(async () => {
    try {
      const res = await fetch("/api/company-settings");
      if (res.ok) {
        const data = await res.json();
        if (data?.success && data.settings) {
          setSettings((prev) => ({ ...prev, ...data.settings }));
        }
      }
    } catch {
      // Preserve defaults safely when offline
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshCompanySettings();
    const handleSync = (e: Event) => {
      const custom = e as CustomEvent<CompanySettings | undefined>;
      if (custom?.detail && custom.detail.companyName) {
        setSettings((prev) => ({ ...prev, ...custom.detail }));
      } else {
        refreshCompanySettings();
      }
    };
    window.addEventListener("drmedex_company_settings_updated", handleSync);
    return () => window.removeEventListener("drmedex_company_settings_updated", handleSync);
  }, [refreshCompanySettings]);

  const setLocalCompanySettings = useCallback((next: CompanySettings) => {
    setSettings((prev) => ({ ...prev, ...next }));
  }, []);

  return (
    <CompanySettingsContext.Provider
      value={{ settings, isLoading, refreshCompanySettings, setLocalCompanySettings }}
    >
      {children}
    </CompanySettingsContext.Provider>
  );
};

export function useCompanySettings() {
  return useContext(CompanySettingsContext);
}
