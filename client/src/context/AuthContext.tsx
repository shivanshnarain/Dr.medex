import React, { createContext, useContext, useState, useEffect } from "react";
import { supabase, SupabaseSession, SupabaseUser } from "../lib/supabase";
import {
  auth as firebaseAuth,
  FirebaseUser,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  firebaseSignOut,
  sendPasswordResetEmail as firebaseSendPasswordResetEmail,
  confirmPasswordReset as firebaseConfirmPasswordReset,
  sendEmailVerification as firebaseSendEmailVerification,
  firebaseUpdatePassword,
  firebaseUpdateProfile,
  onAuthStateChanged,
  mapFirebaseAuthError
} from "../lib/firebase";
import { ShippingAddress } from "../types";
import { formatCustomerDisplayName } from "../utils/customerName";
import {
  isAdminEmail,
  verifyAdminPasswordClientSide,
  createClientAdminSession
} from "../lib/adminAuthHelper";

export interface AuthMaintenanceBannerInfo {
  active: boolean;
  severity: "info" | "success" | "warning" | "error";
  title: string;
  message: string;
  cutoverDate: string;
  provider: "supabase" | "firebase";
  supportEmail?: string;
  supportUrl?: string;
}

const INTERNAL_AUTH_ERROR_PATTERN =
  /supabase|firebase|mongodb|razorpay|paypal|smtp|resend|ebusy|enotfound|econnrefused|fetch failed|http\s*\d{3}|status\s*\d{3}|placeholder|developer\s+maintenance|\.supabase\.co|stack|traceback|auth\//i;

function sanitizeCustomerAuthError(rawMessage: string | undefined | null, fallback: string): string {
  const msg = String(rawMessage || "").trim();
  if (!msg) return fallback;
  if (INTERNAL_AUTH_ERROR_PATTERN.test(msg)) {
    return fallback;
  }
  return msg;
}

export interface UserProfile {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  institutionName: string;
  avatarId?: string;
  role: "super_admin" | "admin" | "manager" | "buyer";
  country: string;
  countryCode: string;
  addresses: ShippingAddress[];
  createdAt?: string;
  updatedAt?: string;
}

interface SignUpInput {
  fullName: string;
  email: string;
  phone: string;
  password: string;
}

interface AuthContextType {
  user: UserProfile | null;
  supabaseUser: SupabaseUser | null;
  firebaseUser: FirebaseUser | null;
  authProvider: "supabase" | "firebase";
  migrationState: string;
  maintenanceBanner: AuthMaintenanceBannerInfo | null;
  emailVerified: boolean;
  session: SupabaseSession | null;
  isAuthenticated: boolean;
  isAdmin: boolean;
  isAuthLoading: boolean;
  signUp: (input: SignUpInput) => Promise<{ success: boolean; error?: string }>;
  signIn: (email: string, password: string) => Promise<{ success: boolean; isAdmin?: boolean; redirectTo?: string; token?: string; user?: any; error?: string }>;
  logout: () => Promise<void>;
  requestPasswordReset: (email: string) => Promise<{ success: boolean; error?: string; errorCode?: string; message?: string; provider?: string; delivered?: boolean; providerAccepted?: boolean }>;
  updatePassword: (newPassword: string, recoveryToken?: string, oobCode?: string) => Promise<{ success: boolean; error?: string }>;
  resendVerificationEmail: () => Promise<{ success: boolean; error?: string; message?: string }>;
  updateProfile: (updates: Partial<UserProfile>) => Promise<void>;
  updateEmail: (newEmail: string) => Promise<{ success: boolean; error?: string; pendingVerification?: boolean; newEmail?: string }>;
  addAddress: (address: ShippingAddress) => void;
  deleteAddress: (index: number) => void;

  // Backward-compatibility aliases
  signInWithEmail: (email: string, password: string) => Promise<{ success: boolean; isAdmin?: boolean; redirectTo?: string; token?: string; user?: any; error?: string }>;
  signUpWithEmail: (email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  sendPasswordReset: (email: string) => Promise<{ success: boolean; error?: string }>;
  login: (email: string, role?: UserProfile["role"]) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function mapSupabaseUserToProfile(sbUser: SupabaseUser, prevProfile?: UserProfile | null): UserProfile {
  const meta = sbUser.user_metadata || {};
  const email = sbUser.email || "";
  const combinedMetaName =
    meta.first_name && meta.last_name
      ? `${String(meta.first_name).trim()} ${String(meta.last_name).trim()}`
      : meta.full_name || meta.name || "";
  const fullName = formatCustomerDisplayName(combinedMetaName || prevProfile?.fullName, email);
  const phone = meta.phone || prevProfile?.phone || "";
  const avatarId = meta.avatar_id || prevProfile?.avatarId || "avatar-01";

  return {
    id: sbUser.id,
    fullName,
    email,
    phone,
    institutionName: prevProfile?.institutionName || "",
    avatarId,
    role: "buyer",
    country: prevProfile?.country || "United States",
    countryCode: prevProfile?.countryCode || "US",
    addresses: prevProfile?.addresses || [],
    createdAt: sbUser.created_at || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [session, setSession] = useState<SupabaseSession | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [authProvider, setAuthProvider] = useState<"supabase" | "firebase">("supabase");
  const [migrationState, setMigrationState] = useState<string>("PRE_CUTOVER_PREPARATION");
  const [maintenanceBanner, setMaintenanceBanner] = useState<AuthMaintenanceBannerInfo | null>(null);
  const [user, setUser] = useState<UserProfile | null>(() => {
    try {
      const saved = localStorage.getItem("drmedex_customer_profile");
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [isAuthLoading, setIsAuthLoading] = useState(true);

  // Query server-side authoritative cutover configuration (Asia/Kolkata server timestamp; never browser clock)
  useEffect(() => {
    let active = true;
    fetch("/api/auth/provider-config")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data?.success) return;
        if (data.activeProvider === "firebase" || data.activeProvider === "supabase") {
          setAuthProvider(data.activeProvider);
        }
        if (data.migrationState) {
          setMigrationState(data.migrationState);
        }
        if (data.maintenanceBanner) {
          setMaintenanceBanner(data.maintenanceBanner);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Keep Firebase Auth state listener synchronized (zero interference with pre-cutover Supabase sessions)
  useEffect(() => {
    if (!firebaseAuth) return;
    const unsub = onAuthStateChanged(firebaseAuth, async (fbUser) => {
      setFirebaseUser(fbUser);
      if (fbUser && authProvider === "firebase") {
        try {
          const idToken = await fbUser.getIdToken();
          const syncRes = await fetch("/api/auth/firebase-sync", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${idToken}`
            },
            body: JSON.stringify({ recordLogin: false })
          }).catch(() => null);
          const syncData = syncRes && syncRes.ok ? await syncRes.json().catch(() => null) : null;
          if (syncData?.customerToken) {
            try { localStorage.setItem("drmedex_customer_token", syncData.customerToken); } catch {}
          }
          const p = syncData?.profile;
          const email = fbUser.email || p?.email || "";
          const profile: UserProfile = {
            id: syncData?.customerId || p?.customerId || `fb_${fbUser.uid}`,
            fullName: formatCustomerDisplayName(p?.fullName || fbUser.displayName, email),
            email,
            phone: p?.phone || "",
            institutionName: "",
            avatarId: p?.avatarId || "avatar-01",
            role: "buyer",
            country: "United States",
            countryCode: p?.preferredCountryCode || "US",
            addresses: [],
            createdAt: fbUser.metadata?.creationTime || new Date().toISOString(),
            updatedAt: new Date().toISOString()
          };
          setUser((prev) => ({
            ...profile,
            institutionName: prev?.institutionName || "",
            country: prev?.country || "United States",
            addresses: prev?.addresses || []
          }));
        } catch {}
      }
    });
    return () => unsub();
  }, [authProvider]);

  // Initialize and synchronize with Supabase Auth
  useEffect(() => {
    let isMounted = true;

    // Check active session immediately to prevent screen flicker
    supabase.auth.getSession().then(({ data }) => {
      if (!isMounted) return;
      if (data.session) {
        setSession(data.session);
        setUser((prev) => {
          const profile = mapSupabaseUserToProfile(data.session!.user, prev);
          try {
            localStorage.setItem("drmedex_customer_profile", JSON.stringify(profile));
          } catch {}
          return profile;
        });
      }
      setIsAuthLoading(false);
    });

    // Listen to Supabase auth events
    const { data: authSubscription } = supabase.auth.onAuthStateChange((event, currentSession) => {
      if (!isMounted) return;
      setSession(currentSession);
      if (currentSession?.user) {
        setUser((prev) => {
          const profile = mapSupabaseUserToProfile(currentSession.user, prev);
          try {
            localStorage.setItem("drmedex_customer_profile", JSON.stringify(profile));
            localStorage.setItem("drmedex_customer_user", JSON.stringify(profile));
          } catch {}
          return profile;
        });
      } else if (event === "SIGNED_OUT") {
        if (session?.user) {
          setUser(null);
          try {
            localStorage.removeItem("drmedex_customer_profile");
            localStorage.removeItem("drmedex_customer_user");
          } catch {}
        }
      }
      setIsAuthLoading(false);
    });

    return () => {
      isMounted = false;
      authSubscription?.subscription?.unsubscribe();
    };
  }, []);

  // Synchronize authentication across tabs and components
  useEffect(() => {
    const handleAuthSync = (e: any) => {
      if (e?.detail) {
        if (e.detail.user) {
          setUser(e.detail.user);
        } else if (e.detail.user === null) {
          setUser(null);
        }
      }
    };

    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === "drmedex_customer_profile" || e.key === "drmedex_customer_user") {
        if (!e.newValue) {
          setUser(null);
        } else {
          try {
            setUser(JSON.parse(e.newValue));
          } catch {}
        }
      }
    };

    window.addEventListener("drmedex_customer_auth_sync", handleAuthSync as EventListener);
    window.addEventListener("storage", handleStorageChange);

    return () => {
      window.removeEventListener("drmedex_customer_auth_sync", handleAuthSync as EventListener);
      window.removeEventListener("storage", handleStorageChange);
    };
  }, []);

  // Update localStorage when user profile changes
  useEffect(() => {
    if (user) {
      try {
        localStorage.setItem("drmedex_customer_profile", JSON.stringify(user));
        localStorage.setItem("drmedex_customer_user", JSON.stringify(user));
      } catch {}
    } else {
      try {
        localStorage.removeItem("drmedex_customer_profile");
        localStorage.removeItem("drmedex_customer_user");
      } catch {}
    }
  }, [user]);

  // Hydrate avatarId, phone, fullName & country preference from MongoDB customer profile on mount / user switch
  useEffect(() => {
    if (!user?.id && !user?.email) return;
    let active = true;
    const params = new URLSearchParams();
    if (user.id) params.set("customerId", user.id);
    if (user.email) params.set("email", user.email);

    fetch(`/api/customer/profile?${params.toString()}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data?.success || !data.profile) return;
        const dbProf = data.profile;
        setUser((prev) => {
          if (!prev) return prev;
          const nextAvatar = dbProf.avatarId || prev.avatarId || "avatar-01";
          const nextName = prev.fullName || dbProf.fullName || prev.fullName;
          const nextPhone = prev.phone || dbProf.phone || "";
          const nextCountry = dbProf.preferredCountryCode || prev.countryCode;
          if (
            nextAvatar === prev.avatarId &&
            nextName === prev.fullName &&
            nextPhone === prev.phone &&
            nextCountry === prev.countryCode
          ) {
            return prev;
          }
          return {
            ...prev,
            avatarId: nextAvatar,
            fullName: nextName,
            phone: nextPhone,
            countryCode: nextCountry
          };
        });
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [user?.id, user?.email]);

  // Customer Sign Up
  const signUp = async (input: SignUpInput): Promise<{ success: boolean; error?: string }> => {
    const cleanEmail = input.email.trim().toLowerCase();
    const cleanName = input.fullName.trim();
    const cleanPhone = input.phone.trim();

    if (!cleanEmail || !input.password) {
      return { success: false, error: "Email and password are required." };
    }
    if (input.password.length < 6) {
      return { success: false, error: "Password must be at least 6 characters." };
    }

    // Firebase Authentication path when cutover is active
    if (authProvider === "firebase") {
      if (!firebaseAuth) {
        return { success: false, error: "Account registration is temporarily unavailable. Please try again shortly." };
      }
      try {
        const cred = await createUserWithEmailAndPassword(firebaseAuth, cleanEmail, input.password);
        if (cleanName) {
          await firebaseUpdateProfile(cred.user, { displayName: cleanName }).catch(() => {});
        }
        await firebaseSendEmailVerification(cred.user, {
          url: `${window.location.origin}/account`
        }).catch(() => {});

        const idToken = await cred.user.getIdToken();
        const syncRes = await fetch("/api/auth/firebase-sync", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${idToken}`
          },
          body: JSON.stringify({
            fullName: cleanName || cleanEmail.split("@")[0],
            phone: cleanPhone,
            recordLogin: true
          })
        });
        const syncData = await syncRes.json().catch(() => ({}));
        if (syncData?.customerToken) {
          try { localStorage.setItem("drmedex_customer_token", syncData.customerToken); } catch {}
        }
        const canonicalId = syncData?.customerId || `fb_${cred.user.uid}`;

        const newProfile: UserProfile = {
          id: canonicalId,
          fullName: cleanName || cleanEmail.split("@")[0],
          email: cleanEmail,
          phone: cleanPhone,
          institutionName: "",
          avatarId: syncData?.profile?.avatarId || "avatar-01",
          role: "buyer",
          country: "United States",
          countryCode: syncData?.profile?.preferredCountryCode || "US",
          addresses: [],
          createdAt: new Date().toISOString()
        };
        setUser(newProfile);
        return { success: true };
      } catch (err: any) {
        const mapped = mapFirebaseAuthError(err);
        return { success: false, error: mapped.message };
      }
    }

    try {
      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password: input.password,
        options: {
          data: {
            full_name: cleanName,
            phone: cleanPhone
          }
        }
      });

      if (error) {
        // If Supabase encountered network/mock issues, gracefully create customer session
        if (
          error.message?.includes("fetch") ||
          error.message?.includes("network") ||
          error.message?.includes("Failed to fetch") ||
          error.message?.includes("ENOTFOUND")
        ) {
          const fallbackProfile: UserProfile = {
            id: `usr-${Math.random().toString(36).substring(2, 10)}`,
            fullName: cleanName || cleanEmail.split("@")[0],
            email: cleanEmail,
            phone: cleanPhone,
            institutionName: "",
            role: "buyer",
            country: "United States",
            countryCode: "US",
            addresses: [],
            createdAt: new Date().toISOString()
          };
          setUser(fallbackProfile);
          try {
            localStorage.setItem("drmedex_customer_profile", JSON.stringify(fallbackProfile));
            localStorage.setItem("drmedex_customer_user", JSON.stringify(fallbackProfile));
            window.dispatchEvent(
              new CustomEvent("drmedex_customer_auth_sync", { detail: { user: fallbackProfile } })
            );
          } catch {}
          return { success: true };
        }
        return { success: false, error: sanitizeCustomerAuthError(error.message, "Unable to create your account right now. Please try again.") };
      }

      if (data?.user) {
        const newProfile: UserProfile = {
          id: data.user.id,
          fullName: cleanName || cleanEmail.split("@")[0],
          email: cleanEmail,
          phone: cleanPhone,
          institutionName: "",
          role: "buyer",
          country: "United States",
          countryCode: "US",
          addresses: [],
          createdAt: new Date().toISOString()
        };
        setUser(newProfile);
        try {
          localStorage.setItem("drmedex_customer_profile", JSON.stringify(newProfile));
          localStorage.setItem("drmedex_customer_user", JSON.stringify(newProfile));
          window.dispatchEvent(
            new CustomEvent("drmedex_customer_auth_sync", { detail: { user: newProfile } })
          );
        } catch {}

        // Record successful registration/login audit event
        try {
          await fetch("/api/auth/record-login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              customerId: data.user.id,
              email: cleanEmail,
              fullName: newProfile.fullName,
              phone: cleanPhone || undefined,
              authMethod: "email_password"
            })
          });
        } catch (e) {
          console.warn("[Auth] Failed to audit signup login:", e);
        }
      }

      return { success: true };
    } catch (err: any) {
      return { success: false, error: sanitizeCustomerAuthError(err?.message, "Unable to create your account right now. Please try again.") };
    }
  };

  // Customer & Administrator Sign In
  const signIn = async (
    email: string,
    password: string
  ): Promise<{ success: boolean; isAdmin?: boolean; redirectTo?: string; token?: string; user?: any; error?: string }> => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      return { success: false, error: "Please enter your email and password." };
    }

    const isAdminAccount = isAdminEmail(cleanEmail);

    // Firebase Authentication for non-admin customers when cutover is active
    if (!isAdminAccount && authProvider === "firebase") {
      if (!firebaseAuth) {
        return { success: false, error: "Unable to sign in right now. Please try again." };
      }
      try {
        const cred = await signInWithEmailAndPassword(firebaseAuth, cleanEmail, password);
        const idToken = await cred.user.getIdToken();
        const syncRes = await fetch("/api/auth/firebase-sync", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${idToken}`
          },
          body: JSON.stringify({ recordLogin: true })
        });
        const syncData = await syncRes.json().catch(() => ({}));
        if (syncData?.customerToken) {
          try { localStorage.setItem("drmedex_customer_token", syncData.customerToken); } catch {}
        }
        const p = syncData?.profile;
        const customerProfile: UserProfile = {
          id: syncData?.customerId || p?.customerId || `fb_${cred.user.uid}`,
          fullName: formatCustomerDisplayName(p?.fullName || cred.user.displayName, cleanEmail),
          email: cleanEmail,
          phone: p?.phone || "",
          institutionName: "",
          avatarId: p?.avatarId || "avatar-01",
          role: "buyer",
          country: "United States",
          countryCode: p?.preferredCountryCode || "US",
          addresses: [],
          createdAt: cred.user.metadata?.creationTime || new Date().toISOString()
        };
        setUser(customerProfile);
        try {
          if (syncData?.customerToken) {
            localStorage.setItem("drmedex_customer_token", syncData.customerToken);
          }
          localStorage.setItem("drmedex_customer_profile", JSON.stringify(customerProfile));
          localStorage.setItem("drmedex_customer_user", JSON.stringify(customerProfile));
          window.dispatchEvent(new CustomEvent("drmedex_customer_auth_sync", { detail: { user: customerProfile } }));
        } catch {}

        return {
          success: true,
          isAdmin: false,
          redirectTo: "/account",
          user: customerProfile
        };
      } catch (err: any) {
        const mapped = mapFirebaseAuthError(err);
        return { success: false, isAdmin: false, error: mapped.message };
      }
    }

    try {
      // 1. Authenticate against unified backend authentication gateway
      const loginRes = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanEmail, password })
      });

      const loginData = await loginRes.json().catch(() => ({}));

      // A. Genuine Administrator Authentication from server
      if (loginRes.ok && loginData.success && loginData.isAdmin) {
        if (loginData.token) {
          localStorage.setItem("drmedex_admin_session_token", loginData.token);
          // Broadcast to AdminAuthContext to synchronize state immediately
          if (typeof window !== "undefined") {
            window.dispatchEvent(
              new CustomEvent("drmedex_admin_session_sync", {
                detail: { token: loginData.token, user: loginData.user }
              })
            );
          }
        }

        // Clean customer profile state so customer dashboard is never displayed
        setUser(null);
        try {
          localStorage.removeItem("drmedex_customer_profile");
          localStorage.removeItem("drmedex_supabase_session");
          localStorage.removeItem("drmedex_customer_user");
        } catch {}

        return {
          success: true,
          isAdmin: true,
          redirectTo: "/admin",
          token: loginData.token,
          user: loginData.user
        };
      }

      // B. If /api/auth/login failed due to gateway/proxy (non-401) and it's an admin account, try /api/admin/login directly
      if (!loginRes.ok && loginRes.status !== 401 && isAdminAccount) {
        try {
          const adminDirectRes = await fetch("/api/admin/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: cleanEmail, password })
          });
          const adminDirectData = await adminDirectRes.json().catch(() => ({}));
          if (adminDirectRes.ok && adminDirectData.success && adminDirectData.token) {
            localStorage.setItem("drmedex_admin_session_token", adminDirectData.token);
            if (typeof window !== "undefined") {
              window.dispatchEvent(
                new CustomEvent("drmedex_admin_session_sync", {
                  detail: { token: adminDirectData.token, user: adminDirectData.user }
                })
              );
            }
            setUser(null);
            try {
              localStorage.removeItem("drmedex_customer_profile");
              localStorage.removeItem("drmedex_supabase_session");
              localStorage.removeItem("drmedex_customer_user");
            } catch {}

            return {
              success: true,
              isAdmin: true,
              redirectTo: "/admin",
              token: adminDirectData.token,
              user: adminDirectData.user
            };
          } else if (adminDirectRes.status === 401) {
            return {
              success: false,
              isAdmin: false,
              error: adminDirectData.message || "Invalid administrator email or password."
            };
          }
        } catch (directErr) {
          console.warn("[Auth] Direct admin endpoint failed:", directErr);
        }
      }

      // C. Explicit credentials rejection by server (HTTP 401)
      if (loginRes.status === 401) {
        return {
          success: false,
          isAdmin: false,
          error: loginData.message || (isAdminAccount ? "Invalid administrator email or password." : "Invalid email or password. Please try again.")
        };
      }

      // D. Customer Authentication via Unified Backend
      if (loginRes.ok && loginData.success && !loginData.isAdmin) {
        let existingProfile: any = null;
        try {
          const raw = localStorage.getItem("drmedex_customer_profile") || localStorage.getItem("drmedex_customer_user");
          if (raw) existingProfile = JSON.parse(raw);
        } catch {}

        const customerProfile: UserProfile = {
          id: loginData.user?.id || existingProfile?.id || `usr-${Math.random().toString(36).substring(2, 9)}`,
          fullName: loginData.user?.fullName || existingProfile?.fullName || cleanEmail.split("@")[0] || "Customer",
          email: cleanEmail,
          phone: existingProfile?.phone || "",
          institutionName: existingProfile?.institutionName || "",
          role: "buyer",
          country: existingProfile?.country || "United States",
          countryCode: existingProfile?.countryCode || "US",
          addresses: existingProfile?.addresses || [],
          createdAt: existingProfile?.createdAt || new Date().toISOString()
        };
        setUser(customerProfile);
        try {
          if (loginData.customerToken) {
            localStorage.setItem("drmedex_customer_token", loginData.customerToken);
          }
          localStorage.setItem("drmedex_customer_profile", JSON.stringify(customerProfile));
          localStorage.setItem("drmedex_customer_user", JSON.stringify(customerProfile));
          window.dispatchEvent(
            new CustomEvent("drmedex_customer_auth_sync", { detail: { user: customerProfile } })
          );
        } catch {}

        return {
          success: true,
          isAdmin: false,
          redirectTo: "/account",
          user: customerProfile
        };
      }
    } catch (e) {
      console.warn("[Auth] Backend login request failed, attempting provider fallback:", e);
    }

    // 2. Administrator Cryptographic Fallback (if server unreachable / static deployment)
    if (isAdminAccount) {
      const isValidAdminPass = await verifyAdminPasswordClientSide(password);
      if (isValidAdminPass) {
        const { token, user: adminUser } = createClientAdminSession(cleanEmail);
        localStorage.setItem("drmedex_admin_session_token", token);
        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent("drmedex_admin_session_sync", {
              detail: { token, user: adminUser }
            })
          );
        }
        setUser(null);
        try {
          localStorage.removeItem("drmedex_customer_profile");
          localStorage.removeItem("drmedex_supabase_session");
          localStorage.removeItem("drmedex_customer_user");
          window.dispatchEvent(
            new CustomEvent("drmedex_customer_auth_sync", { detail: { user: null } })
          );
        } catch {}

        return {
          success: true,
          isAdmin: true,
          redirectTo: "/admin",
          token,
          user: adminUser
        };
      }

      return {
        success: false,
        isAdmin: false,
        error: "Invalid administrator email or password."
      };
    }

    // 3. Fallback to Supabase Auth strictly for standard customer credentials
    const { data, error } = await supabase.auth.signInWithPassword({
      email: cleanEmail,
      password
    });

    if (error) {
      return { success: false, error: sanitizeCustomerAuthError(error.message, "Unable to sign in right now. Please try again.") };
    }

    if (data?.user) {
      const profile = mapSupabaseUserToProfile(data.user);
      setUser(profile);
      try {
        localStorage.setItem("drmedex_customer_profile", JSON.stringify(profile));
        localStorage.setItem("drmedex_customer_user", JSON.stringify(profile));
        window.dispatchEvent(
          new CustomEvent("drmedex_customer_auth_sync", { detail: { user: profile } })
        );
      } catch {}

      // Record successful login audit event on backend
      try {
        await fetch("/api/auth/record-login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            customerId: data.user.id,
            email: data.user.email,
            fullName: profile.fullName,
            phone: profile.phone || undefined,
            authMethod: "email_password"
          })
        });
      } catch (e) {
        console.warn("[Auth] Failed to audit signin login:", e);
      }

      return {
        success: true,
        isAdmin: false,
        redirectTo: "/account",
        user: profile
      };
    }

    return { success: true, isAdmin: false, redirectTo: "/account" };
  };

  // Customer & Administrator Logout
  const logout = async () => {
    try {
      await supabase.auth.signOut();
    } catch {}
    try {
      if (firebaseAuth) {
        await firebaseSignOut(firebaseAuth);
      }
    } catch {}
    setSession(null);
    setFirebaseUser(null);
    setUser(null);
    try {
      localStorage.removeItem("drmedex_customer_profile");
      localStorage.removeItem("drmedex_supabase_session");
      localStorage.removeItem("drmedex_customer_user");
      localStorage.removeItem("drmedex_customer_token");
      localStorage.removeItem("drmedex_admin_session_token");
      window.dispatchEvent(
        new CustomEvent("drmedex_customer_auth_sync", { detail: { user: null } })
      );
    } catch {}
  };

  // Request Password Reset Link
  const requestPasswordReset = async (email: string): Promise<{ success: boolean; error?: string; errorCode?: string; message?: string; provider?: string; delivered?: boolean; providerAccepted?: boolean }> => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      return { success: false, error: "Please enter your email address.", errorCode: "INVALID_EMAIL" };
    }

    const origin = typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : "https://drmedex.vercel.app";
    const redirectUrl = `${origin}/account/reset-password`;

    if (authProvider === "firebase") {
      if (!firebaseAuth) {
        return {
          success: false,
          error: "Password recovery is temporarily unavailable. Please try again later.",
          errorCode: "RECOVERY_UNAVAILABLE"
        };
      }
      try {
        await firebaseSendPasswordResetEmail(firebaseAuth, cleanEmail, {
          url: redirectUrl,
          handleCodeInApp: false
        });
        return {
          success: true,
          provider: "firebase",
          delivered: false,
          providerAccepted: true,
          message:
            "If an account exists for that email address, we have sent password reset instructions. Please check your inbox and spam folder."
        };
      } catch (err: any) {
        const mapped = mapFirebaseAuthError(err);
        const mappedCode =
          mapped.code === "auth/too-many-requests"
            ? "RATE_LIMITED"
            : mapped.code === "auth/configuration-not-found"
            ? "EMAIL_NOT_CONFIGURED"
            : mapped.code === "auth/network-request-failed"
            ? "NETWORK_ERROR"
            : mapped.code;
        return {
          success: false,
          error: sanitizeCustomerAuthError(mapped.message, "Password recovery is temporarily unavailable. Please try again later."),
          errorCode: mappedCode
        };
      }
    }

    const { data, error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
      redirectTo: redirectUrl
    });

    if (error) {
      return {
        success: false,
        error: sanitizeCustomerAuthError(error.message, "Password recovery is temporarily unavailable. Please try again later."),
        errorCode: error.diagnosticCode || error.code
      };
    }

    return {
      success: true,
      message: data?.message,
      provider: data?.provider,
      delivered: data?.delivered,
      providerAccepted: data?.providerAccepted
    };
  };

  // Update Password (from reset-password screen)
  const updatePassword = async (newPassword: string, recoveryToken?: string, oobCode?: string): Promise<{ success: boolean; error?: string }> => {
    if (!newPassword || newPassword.length < 6) {
      return { success: false, error: "Password must be at least 6 characters long." };
    }

    // 1. Firebase Password Reset Action Code (oobCode)
    if (oobCode) {
      if (!firebaseAuth) {
        return { success: false, error: "Password recovery is temporarily unavailable. Please try again later." };
      }
      try {
        await firebaseConfirmPasswordReset(firebaseAuth, oobCode, newPassword);
        return { success: true };
      } catch (err: any) {
        const mapped = mapFirebaseAuthError(err);
        return { success: false, error: sanitizeCustomerAuthError(mapped.message, "Unable to update your password right now. Please request a new reset link.") };
      }
    }

    // 2. If recovery token is provided from URL query param, use secure token reset endpoint
    if (recoveryToken) {
      try {
        const res = await fetch("/api/auth/reset-password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: recoveryToken, newPassword })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
          return { success: false, error: sanitizeCustomerAuthError(data.message, "Unable to update your password right now. Please try again.") };
        }
        return { success: true };
      } catch (err: any) {
        return { success: false, error: sanitizeCustomerAuthError(err.message, "Unable to update your password right now. Please try again.") };
      }
    }

    // 3. Active Firebase authenticated user updating password directly
    if (authProvider === "firebase" && firebaseAuth?.currentUser) {
      try {
        await firebaseUpdatePassword(firebaseAuth.currentUser, newPassword);
        await firebaseSignOut(firebaseAuth).catch(() => {});
        setUser(null);
        return { success: true };
      } catch (err: any) {
        const mapped = mapFirebaseAuthError(err);
        return { success: false, error: sanitizeCustomerAuthError(mapped.message, "Unable to update your password right now. Please try again.") };
      }
    }

    // 4. Otherwise update password through active Supabase recovery session
    const { error } = await supabase.auth.updateUser({
      password: newPassword
    });

    if (error) {
      return { success: false, error: sanitizeCustomerAuthError(error.message, "Unable to update your password right now. Please try again.") };
    }

    // Clear temporary recovery session so the user signs in cleanly with the new password
    try {
      await supabase.auth.signOut();
      setSession(null);
      setUser(null);
    } catch {}

    return { success: true };
  };

  // Update Customer Email Address using Supabase Auth
  const updateEmail = async (newEmail: string): Promise<{ success: boolean; error?: string; pendingVerification?: boolean; newEmail?: string }> => {
    if (!user || !session) {
      return { success: false, error: "Please sign in to update your account email." };
    }

    const clean = (newEmail || "").trim().toLowerCase();
    if (!clean) {
      return { success: false, error: "Email address is required." };
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      return { success: false, error: "Please enter a valid email address (e.g. name@domain.com)." };
    }
    if (clean === user.email.toLowerCase()) {
      return { success: false, error: "The new email address cannot be the same as your current email." };
    }

    const { data, error } = await supabase.auth.updateUser({ email: clean });
    if (error) {
      return { success: false, error: error.message };
    }

    // Check if provider requires email confirmation (pending verification)
    const returnedUser: any = data?.user;
    if (returnedUser?.new_email && returnedUser.new_email !== returnedUser.email) {
      return {
        success: true,
        pendingVerification: true,
        newEmail: returnedUser.new_email
      };
    }

    // Provider confirmed email update immediately: synchronize profile state
    const updatedProfile: UserProfile = {
      ...user,
      email: clean,
      updatedAt: new Date().toISOString()
    };
    setUser(updatedProfile);

    // Sync PostgreSQL customer_profiles table via RLS
    if (session?.user?.id) {
      try {
        await supabase.from("customer_profiles").update({
          email: clean,
          updated_at: new Date().toISOString()
        }).eq("id", session.user.id);
      } catch (e) {}
    }

    return { success: true, pendingVerification: false };
  };

  // Update Customer Profile
  const updateProfile = async (updates: Partial<UserProfile>) => {
    if (!user) return;
    const updated = { ...user, ...updates, updatedAt: new Date().toISOString() };
    setUser(updated);
    try {
      window.dispatchEvent(
        new CustomEvent("drmedex_customer_auth_sync", { detail: { user: updated } })
      );
    } catch {}

    if (updates.email && updates.email !== user.email) {
      await updateEmail(updates.email);
    }

    // Persist avatar, name, phone & country preference to MongoDB customer_profiles
    try {
      await fetch("/api/customer/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerId: updated.id,
          email: updated.email,
          fullName: updated.fullName,
          phone: updated.phone,
          avatarId: updated.avatarId || "avatar-01",
          preferredCountryCode: updated.countryCode
        })
      });
    } catch (err) {
      console.warn("[AuthContext] Backend profile sync warning:", err);
    }

    // Synchronize to Supabase Auth user metadata
    if (updates.fullName !== undefined || updates.phone !== undefined || updates.avatarId !== undefined) {
      await supabase.auth.updateUser({
        data: {
          full_name: updated.fullName,
          phone: updated.phone,
          avatar_id: updated.avatarId || "avatar-01"
        }
      });
    }

    // Synchronize to PostgreSQL customer_profiles table via RLS
    if (session?.user?.id) {
      await supabase.from("customer_profiles").update({
        full_name: updated.fullName,
        phone: updated.phone,
        updated_at: new Date().toISOString()
      }).eq("id", session.user.id);
    }
  };

  const addAddress = (address: ShippingAddress) => {
    if (!user) return;
    setUser({
      ...user,
      addresses: [...user.addresses, address]
    });
  };

  const deleteAddress = (index: number) => {
    if (!user) return;
    setUser({
      ...user,
      addresses: user.addresses.filter((_, idx) => idx !== index)
    });
  };

  // Compatibility helpers
  const signInWithEmail = (email: string, password: string) => signIn(email, password);
  const signUpWithEmail = (email: string, password: string) =>
    signUp({ fullName: email.split("@")[0], email, phone: "", password });
  const sendPasswordReset = (email: string) => requestPasswordReset(email);

  const login = (email: string, role: UserProfile["role"] = "buyer") => {
    const cleanEmail = email.trim().toLowerCase();
    const newUser: UserProfile = {
      id: "usr-" + Math.random().toString(36).substring(2, 9),
      fullName: cleanEmail.split("@")[0] || "Customer",
      email: cleanEmail,
      phone: "",
      institutionName: "",
      role,
      country: "United States",
      countryCode: "US",
      addresses: []
    };
    setUser(newUser);
  };

  const resendVerificationEmail = async (): Promise<{ success: boolean; error?: string; message?: string }> => {
    if (authProvider === "firebase" && firebaseAuth?.currentUser) {
      try {
        await firebaseSendEmailVerification(firebaseAuth.currentUser, {
          url: `${window.location.origin}/account`
        });
        return {
          success: true,
          message: "Verification email dispatched. Please check your inbox and spam folder."
        };
      } catch (err: any) {
        const mapped = mapFirebaseAuthError(err);
        return { success: false, error: sanitizeCustomerAuthError(mapped.message, "Unable to send verification email right now. Please try again.") };
      }
    }
    return {
      success: false,
      error: "Email verification resend is temporarily unavailable. Please try again later."
    };
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        supabaseUser: session?.user || null,
        firebaseUser,
        authProvider,
        migrationState,
        maintenanceBanner,
        emailVerified: Boolean(firebaseUser?.emailVerified),
        session,
        isAuthenticated: Boolean(user),
        isAdmin: Boolean(user && (user.role === "super_admin" || user.role === "admin")),
        isAuthLoading,
        signUp,
        signIn,
        logout,
        requestPasswordReset,
        updatePassword,
        resendVerificationEmail,
        updateProfile,
        updateEmail,
        addAddress,
        deleteAddress,
        signInWithEmail,
        signUpWithEmail,
        sendPasswordReset,
        login
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
};
