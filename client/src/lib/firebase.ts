import { initializeApp, getApps, getApp, FirebaseApp } from "firebase/app";
import { getFirestore, Firestore } from "firebase/firestore";
import {
  getAuth,
  Auth,
  User as FirebaseUser,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  sendPasswordResetEmail,
  verifyPasswordResetCode,
  confirmPasswordReset,
  sendEmailVerification,
  applyActionCode,
  updatePassword as firebaseUpdatePassword,
  updateProfile as firebaseUpdateProfile,
  onAuthStateChanged
} from "firebase/auth";

/**
 * Firebase Client SDK Configuration for DR.MEDEX Global
 * Shared across Cloud Firestore (Customer Reviews) and Firebase Authentication
 * (Scheduled Supabase -> Firebase customer auth cutover: 20 November 2027 00:00 IST).
 * Server secrets and Admin SDK keys are NEVER exposed here.
 */
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || "",
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "drmedex.firebaseapp.com",
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || "drmedex",
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || "drmedex.firebasestorage.app",
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "874229763738",
  appId: import.meta.env.VITE_FIREBASE_APP_ID || "",
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || "G-S976CKT5YJ"
};

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey &&
  firebaseConfig.projectId &&
  firebaseConfig.appId
);

let appInstance: FirebaseApp | null = null;
let dbInstance: Firestore | null = null;
let authInstance: Auth | null = null;

try {
  if (firebaseConfig.apiKey) {
    appInstance = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
    dbInstance = getFirestore(appInstance);
    authInstance = getAuth(appInstance);
  }
} catch (err) {
  console.warn("[Firebase] Client SDK initialization notice:", err);
}

export function mapFirebaseAuthError(err: any): { code: string; message: string } {
  const code = String(err?.code || "").trim();
  switch (code) {
    case "auth/configuration-not-found":
      return {
        code,
        message: "Firebase Authentication is not enabled yet in the Firebase Console for project 'drmedex'."
      };
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return {
        code,
        message: "Invalid email or password. If your account was migrated from an earlier system, use Forgot Password to set a new password."
      };
    case "auth/email-already-in-use":
      return {
        code,
        message: "An account with this email already exists. Please sign in or use Forgot Password."
      };
    case "auth/weak-password":
      return {
        code,
        message: "Password is too weak. Please choose a stronger password with at least 6 characters."
      };
    case "auth/invalid-email":
      return {
        code,
        message: "Please enter a valid email address."
      };
    case "auth/expired-action-code":
      return {
        code,
        message: "This password recovery or verification link has expired. Please request a new link."
      };
    case "auth/invalid-action-code":
      return {
        code,
        message: "This recovery or verification link is invalid or has already been used."
      };
    case "auth/too-many-requests":
      return {
        code,
        message: "Too many authentication attempts. Please wait a few minutes before retrying."
      };
    case "auth/unauthorized-domain":
      return {
        code,
        message: "This domain is not authorized in Firebase Authentication settings (add drmedex.vercel.app under Authorized Domains)."
      };
    case "auth/network-request-failed":
      return {
        code,
        message: "Network error communicating with Firebase Authentication. Check your internet connection."
      };
    default:
      return {
        code: code || "auth/error",
        message: String(err?.message || "Authentication request failed. Please try again.")
      };
  }
}

export const app = appInstance;
export const db = dbInstance;
export const auth = authInstance;

export {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  firebaseSignOut,
  sendPasswordResetEmail,
  verifyPasswordResetCode,
  confirmPasswordReset,
  sendEmailVerification,
  applyActionCode,
  firebaseUpdatePassword,
  firebaseUpdateProfile,
  onAuthStateChanged
};
export type { FirebaseUser };
export default appInstance;
