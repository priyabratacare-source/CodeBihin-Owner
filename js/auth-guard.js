import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getFirestore,
  doc,
  getDoc,
  collection,
  addDoc,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { FIREBASE_CONFIG, AUTHORIZED_OWNER_EMAIL } from "./firebase-config.js";

export const app = initializeApp(FIREBASE_CONFIG);
export const auth = getAuth(app);
export const db = getFirestore(app);

let cachedIp = null;

/**
 * Best-effort public IP lookup for audit logs (free, no paid backend needed).
 */
export async function getClientIp() {
  if (cachedIp) return cachedIp;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch("https://api.ipify.org?format=json", { signal: controller.signal });
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      if (typeof data?.ip === "string" && data.ip.length <= 64) {
        cachedIp = data.ip;
        return cachedIp;
      }
    }
  } catch {
    // Offline or blocked IP lookup — record "unavailable" cleanly
  }
  return "unavailable";
}

/**
 * Appends an immutable audit log record with IP address and User-Agent.
 */
export async function writeAuditLog({ action, targetUid = null, reason = "", metadata = {} }) {
  const user = auth.currentUser;
  if (!user) return;
  const ipAddress = await getClientIp();
  try {
    await addDoc(collection(db, "adminLogs"), {
      actorUid: user.uid,
      actorEmail: String(user.email || "").toLowerCase(),
      action: String(action || "OWNER_ACTION").slice(0, 100),
      targetUid: targetUid ? String(targetUid).slice(0, 128) : null,
      reason: String(reason || "").slice(0, 500),
      ipAddress: String(ipAddress || "unavailable").slice(0, 64),
      userAgent: String(navigator.userAgent || "").slice(0, 300),
      metadata: metadata && typeof metadata === "object" ? metadata : {},
      createdAt: serverTimestamp(),
    });
  } catch (e) {
    console.warn("Audit log write skipped:", e.message);
  }
}

/**
 * Verifies STRICT zero-bypass owner authorization (ALL checks required):
 * 1. Authenticated Firebase user
 * 2. emailVerified === true
 * 3. email === "priyabratapatra2007@gmail.com"
 * 4. Server-issued custom claim { owner: true }
 * 5. Firestore document admins/{uid} EXISTS with active === true AND role === "owner"
 *
 * Firestore Security Rules independently enforce all 5 checks server-side.
 */
export async function verifyOwnerClaims(user) {
  if (!user) return { ok: false, reason: "UNAUTHENTICATED" };
  let tokenResult;
  try {
    tokenResult = await user.getIdTokenResult(true);
  } catch {
    return { ok: false, reason: "ACCESS_DENIED", email: String(user.email || "").toLowerCase(), isVerified: false, hasOwnerClaim: false, hasAdminDoc: false };
  }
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
      hasAdminDoc: false,
    };
  }

  let hasAdminDoc = false;
  try {
    const adminSnap = await getDoc(doc(db, "admins", user.uid));
    if (adminSnap.exists()) {
      const data = adminSnap.data();
      hasAdminDoc = data?.active === true && data?.role === "owner";
    }
  } catch {
    hasAdminDoc = false;
  }

  if (!hasAdminDoc) {
    return {
      ok: false,
      reason: "ACCESS_DENIED",
      email,
      isVerified,
      hasOwnerClaim,
      hasAdminDoc: false,
    };
  }

  return { ok: true, user, email };
}

/**
 * Signs in with Firebase Email/Password authentication ONLY.
 * No public registration, no Google Sign-In, zero paid Cloud Functions.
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
  await writeAuditLog({
    action: "OWNER_LOGIN",
    targetUid: cred.user.uid,
    reason: "Owner signed in via Email/Password",
  });
  return cred.user;
}

export async function signOutOwner() {
  if (auth.currentUser) {
    await writeAuditLog({
      action: "OWNER_LOGOUT",
      targetUid: auth.currentUser.uid,
      reason: "Owner signed out",
    });
  }
  await signOut(auth);
  window.location.href = "login.html";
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
