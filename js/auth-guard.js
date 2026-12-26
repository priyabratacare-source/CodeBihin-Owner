import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-functions.js";
import { FIREBASE_CONFIG, AUTHORIZED_OWNER_EMAIL } from "./firebase-config.js";

export const app = initializeApp(FIREBASE_CONFIG);
export const auth = getAuth(app);
export const db = getFirestore(app);
export const functions = getFunctions(app);

export function callBackend(name, payload = {}) {
  const fn = httpsCallable(functions, name);
  return fn(payload).then((res) => res.data);
}

/**
 * Verifies STRICT server-issued owner authorization:
 * 1. Signed-in Firebase Authentication user
 * 2. emailVerified === true
 * 3. email === "priyabratapatra2007@gmail.com"
 * 4. Server-issued custom claim { owner: true }
 *
 * Frontend check is UX-only; Firestore Security Rules and Cloud Functions
 * independently enforce the exact same requirements server-side.
 */
export async function verifyOwnerClaims(user) {
  if (!user) return { ok: false, reason: "UNAUTHENTICATED" };
  const tokenResult = await user.getIdTokenResult(true);
  const email = String(user.email || "").toLowerCase();
  const isVerified = user.emailVerified === true;
  const hasOwnerClaim = tokenResult.claims?.owner === true;

  if (email !== AUTHORIZED_OWNER_EMAIL || !isVerified || !hasOwnerClaim) {
    return {
      ok: false,
      reason: "ACCESS_DENIED",
      email,
      isVerified,
      hasOwnerClaim,
    };
  }
  return { ok: true, user, email };
}

/**
 * Signs in with Firebase Email/Password authentication ONLY.
 * No public registration and no Google Sign-In.
 * Does NOT call any owner backend API unless verifyOwnerClaims() succeeds.
 */
export async function signInOwnerWithEmail(email, password) {
  const cred = await signInWithEmailAndPassword(auth, String(email || "").trim(), String(password || ""));
  const check = await verifyOwnerClaims(cred.user);
  if (!check.ok) {
    const err = new Error("ACCESS DENIED");
    err.code = "ACCESS_DENIED";
    err.details = check;
    throw err;
  }
  try {
    await callBackend("adminRecordLogin", {});
  } catch (e) {
    console.warn("adminRecordLogin skipped:", e.message);
  }
  return cred.user;
}

export function signOutOwner() {
  return signOut(auth).then(() => {
    window.location.href = "login.html";
  });
}

export function requireOwnerSession() {
  return new Promise((resolve) => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      unsub();
      if (!user) {
        window.location.href = "login.html";
        return;
      }
      const check = await verifyOwnerClaims(user);
      if (!check.ok) {
        window.location.href = "login.html?denied=1";
        return;
      }
      resolve(user);
    });
  });
}
