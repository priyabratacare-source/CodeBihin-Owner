import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  orderBy,
  limitToLast,
  onSnapshot,
  getDocs,
  serverTimestamp,
  increment,
  arrayUnion,
  arrayRemove,
  writeBatch,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { FIREBASE_CONFIG, AUTHORIZED_OWNER_EMAIL } from "../firebase-config.js";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, uploadToSupabase, upsertLiveLocation, triggerEmergencyAlertInSupabase } from "../supabase-config.js";

const app = initializeApp(FIREBASE_CONFIG);
const auth = getAuth(app);
const db = getFirestore(app);

let currentUser = null;
let myProfile = null;
let isVerifiedOwner = false;
let settings = { maintenanceMode: false, callingEnabled: true, liveLocationEnabled: true, mediaSharingEnabled: true, messagingEnabled: true, appNotice: "" };
let activeTab = "chats"; // "chats" | "status" | "groups" | "calls"
let conversations = [];
let groups = [];
let statuses = [];
const viewedStatusIds = new Set();
let callHistory = [];
let activeChat = null; // { kind: "dm"|"group", id, title, peerUid, sub }
let lastMessages = [];
let unsubMessages = null;
let unsubConvs = null;
let unsubGroups = null;
let unsubStatuses = null;
let unsubCallsIn = null;
let unsubCallsOut = null;
let seenMsgIds = new Set();
let permErrors = new Map();

// WebRTC Calling state
const RTC_CFG = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:stun1.l.google.com:19302" }] };
let pc = null;
let localStream = null;
let activeCallId = null;
let unsubActiveCall = null;
let unsubIce = [];
let callTimerInt = null;
let callSeconds = 0;
let isMicMuted = false;
let isCamOff = false;
let mediaRecorder = null;
let voiceChunks = [];

// Story viewer state
let storyQueue = [];
let storyIndex = 0;
let storyTimer = null;

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pairId = (a, b) => [a, b].sort().join("_");
const fmtTime = (ms) => (ms ? new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "");
const fmtDateShort = (ms) => (ms ? new Date(ms).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "");

const safeBg = (raw) => {
  const s = String(raw || "").trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(s)) return s;
  if (/^linear-gradient\([a-zA-Z0-9#%,.\s-]+\)$/.test(s)) return s;
  return "#0b4447";
};

let toastTimer = null;
function toast(msg, type = "info") {
  const el = $("cb-toast");
  if (!el) return;
  el.textContent = String(msg || "");
  el.className = `cb-toast show ${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = "cb-toast"; }, 3800);
}

function humanPermError(area, err) {
  const code = err?.code || "";
  const msg = String(err?.message || err || "Unknown error");
  if (code === "permission-denied" || msg.toLowerCase().includes("insufficient permissions")) {
    return `${area}: Permission denied. Ensure your account is APPROVED (not pending/suspended/blocked) and click 'Refresh Access'.`;
  }
  return `${area}: ${msg}`;
}

function recordPermError(key, area, err) {
  if (!err) { permErrors.delete(key); }
  else { permErrors.set(key, humanPermError(area, err)); }
  paintPermStatus();
}

function paintPermStatus() {
  const pill = $("perm-pill");
  const bar = $("perm-diag-bar");
  const textEl = $("perm-diag-text");
  const railStat = $("rail-user-stat");

  if (!currentUser) {
    if (pill) { pill.textContent = "● Signed out"; pill.className = "perm-pill"; }
    return;
  }
  const acct = String(myProfile?.accountStatus || "UNKNOWN");
  if (permErrors.size > 0) {
    const first = [...permErrors.values()][0];
    if (pill) { pill.textContent = `⚠ ${permErrors.size} issue`; pill.className = "perm-pill warn"; }
    if (bar && textEl) { textEl.textContent = first; bar.classList.remove("hidden"); }
    if (railStat) railStat.textContent = `⚠ ${acct} • Check access`;
  } else {
    if (pill) { pill.textContent = isVerifiedOwner ? "● Owner Ready" : "● Approved"; pill.className = "perm-pill ok"; }
    if (bar) bar.classList.add("hidden");
    if (railStat) railStat.textContent = isVerifiedOwner ? "● Owner • Verified" : `● ${acct}`;
  }
}

// Smooth Slidebar & Dark Mode Preferences
if (localStorage.getItem("cb_web_dark") === "1") document.body.classList.add("dark");
if (localStorage.getItem("cb_chat_rail_expanded") === "1") document.body.classList.add("rail-expanded");

$("btn-theme").onclick = () => {
  document.body.classList.toggle("dark");
  localStorage.setItem("cb_web_dark", document.body.classList.contains("dark") ? "1" : "0");
};

function closeMobileDrawer() {
  document.body.classList.remove("drawer-open");
  $("drawer-backdrop")?.classList.remove("show");
}

$("btn-rail-toggle").onclick = () => {
  if (window.innerWidth <= 860) {
    closeMobileDrawer();
    return;
  }
  document.body.classList.toggle("rail-expanded");
  localStorage.setItem("cb_chat_rail_expanded", document.body.classList.contains("rail-expanded") ? "1" : "0");
};
if ($("btn-mobile-drawer")) {
  $("btn-mobile-drawer").onclick = () => {
    document.body.classList.add("drawer-open");
    $("drawer-backdrop")?.classList.add("show");
  };
}
if ($("drawer-backdrop")) $("drawer-backdrop").onclick = closeMobileDrawer;

// Emoji picker
const EMOJIS = ["😀", "😂", "❤️", "👍", "🙏", "🎉", "🔥", "😍", "😎", "👏", "🤝", "💯", "😢", "😮", "✅", "📍"];
$("emoji-popover").innerHTML = EMOJIS.map((e) => `<button type="button">${e}</button>`).join("");
$("emoji-popover").querySelectorAll("button").forEach((b) => {
  b.onclick = () => { $("msg-input").value += b.textContent; $("msg-input").focus(); $("emoji-popover").classList.add("hidden"); };
});
$("btn-emoji").onclick = () => $("emoji-popover").classList.toggle("hidden");

// Web-loaded Free Sticker Pack (Google Noto 512px PNG CDN + localStorage Favourites)
const NOTO_BASE = (code) => `https://fonts.gstatic.com/s/e/notoemoji/latest/${code}/512.png`;
const WEB_STICKERS = [
  { label: "Laugh", url: NOTO_BASE("1f602") }, { label: "Fire", url: NOTO_BASE("1f525") },
  { label: "100%", url: NOTO_BASE("1f4af") }, { label: "Party", url: NOTO_BASE("1f973") },
  { label: "Cool", url: NOTO_BASE("1f60e") }, { label: "Rocket", url: NOTO_BASE("1f680") },
  { label: "Heart", url: NOTO_BASE("2764_fe0f") }, { label: "Heart Eyes", url: NOTO_BASE("1f60d") },
  { label: "Hug", url: NOTO_BASE("1f917") }, { label: "Rose", url: NOTO_BASE("1f339") },
  { label: "Namaste", url: NOTO_BASE("1f64f") }, { label: "Hello", url: NOTO_BASE("1f44b") },
  { label: "Thumbs Up", url: NOTO_BASE("1f44d") }, { label: "Clap", url: NOTO_BASE("1f44f") },
  { label: "Congrats", url: NOTO_BASE("1f389") }, { label: "Done", url: NOTO_BASE("2705") },
];
const getFavStickers = () => { try { return new Set(JSON.parse(localStorage.getItem("cb_fav_stickers") || "[]")); } catch { return new Set(); } };
const toggleFavSticker = (url) => {
  const s = getFavStickers();
  if (s.has(url)) s.delete(url); else s.add(url);
  localStorage.setItem("cb_fav_stickers", JSON.stringify([...s]));
  return s;
};
if ($("btn-stickers")) {
  $("btn-stickers").onclick = () => {
    if (!activeChat) return toast("Open a chat first.", "error");
    const renderStickerModal = () => {
      const favs = getFavStickers();
      $("modal-title").textContent = "Stickers (Click to Send • ★ Favourite)";
      $("modal-body").innerHTML = `
        ${favs.size ? `<div style="font-size:11px;font-weight:700;color:#b45309;margin-bottom:6px">★ FAVOURITES</div>
          <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:12px">
            ${WEB_STICKERS.filter((x) => favs.has(x.url)).map((st) => `
              <div style="position:relative;background:#fffbeb;border-radius:12px;padding:8px;text-align:center;cursor:pointer" data-send-sticker="${esc(st.url)}" data-label="${esc(st.label)}">
                <img src="${esc(st.url)}" alt="${esc(st.label)}" style="width:52px;height:52px;object-fit:contain" />
                <button type="button" data-fav-sticker="${esc(st.url)}" style="position:absolute;top:2px;right:4px;border:none;background:transparent;cursor:pointer;color:#f59e0b;font-size:13px">★</button>
              </div>`).join("")}
          </div>` : ""}
        <div style="font-size:11px;font-weight:700;color:#64748b;margin-bottom:6px">ALL STICKERS</div>
        <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;max-height:260px;overflow-y:auto">
          ${WEB_STICKERS.map((st) => {
            const isF = favs.has(st.url);
            return `<div style="position:relative;background:#f8fafc;border-radius:12px;padding:8px;text-align:center;cursor:pointer" data-send-sticker="${esc(st.url)}" data-label="${esc(st.label)}">
              <img src="${esc(st.url)}" alt="${esc(st.label)}" style="width:52px;height:52px;object-fit:contain" />
              <button type="button" data-fav-sticker="${esc(st.url)}" style="position:absolute;top:2px;right:4px;border:none;background:transparent;cursor:pointer;color:${isF ? "#f59e0b" : "#94a3b8"};font-size:13px">${isF ? "★" : "☆"}</button>
            </div>`;
          }).join("")}
        </div>`;
      $("modal-body").querySelectorAll("[data-fav-sticker]").forEach((fb) => {
        fb.onclick = (ev) => { ev.stopPropagation(); toggleFavSticker(fb.dataset.favSticker); renderStickerModal(); };
      });
      $("modal-body").querySelectorAll("[data-send-sticker]").forEach((card) => {
        card.onclick = async () => {
          $("modal-bg").classList.add("hidden");
          try {
            await sendMessagePayload({ text: card.dataset.label || "Sticker", messageType: "STICKER", mediaUrl: card.dataset.sendSticker, mediaName: card.dataset.label });
          } catch (err) { toast(humanPermError("Sticker", err), "error"); }
        };
      });
    };
    renderStickerModal();
    $("modal-bg").classList.remove("hidden");
  };
}

function showDesktopNotif(title, body) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  if (document.visibilityState === "visible") return;
  try { new Notification(title, { body, icon: "assets/logo.svg" }); } catch {}
}

// 1. Live Maintenance Gate & Remote Notice (Owner can log in and bypass Maintenance Mode)
onSnapshot(doc(db, "systemSettings", "global"), (snap) => {
  if (snap.exists()) settings = { ...settings, ...snap.data() };
  if (settings.maintenanceMode && currentUser && !isVerifiedOwner) {
    $("maintenance-msg").textContent = settings.maintenanceMessage || "CodeBihin is undergoing scheduled maintenance.";
    $("maintenance-view").classList.remove("hidden");
    $("login-view").classList.add("hidden");
    $("app-view").classList.add("hidden");
    return;
  }
  $("maintenance-view").classList.add("hidden");
  if (currentUser) $("app-view").classList.remove("hidden");
  else $("login-view").classList.remove("hidden");

  const noticeText = settings.maintenanceMode && isVerifiedOwner
    ? "🛠 Maintenance Mode ON (Owner Bypass Active) — regular users are locked out."
    : (settings.appNotice || "");
  if (noticeText) {
    $("app-notice").textContent = noticeText;
    $("app-notice").classList.remove("hidden");
  } else {
    $("app-notice").classList.add("hidden");
  }
}, () => {});

// 2. Login Form
$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("login-err").classList.add("hidden");
  const btn = $("login-submit-btn");
  btn.disabled = true;
  btn.textContent = "Signing in…";
  try {
    await signInWithEmailAndPassword(auth, $("login-email").value.trim(), $("login-password").value);
  } catch (err) {
    $("login-err").textContent = err.message || "Sign-in failed.";
    $("login-err").classList.remove("hidden");
  } finally {
    btn.disabled = false;
    btn.textContent = "Sign In";
  }
});

$("btn-signout").onclick = () => signOut(auth);
$("btn-notif-perm").onclick = async () => {
  if (!("Notification" in window)) return toast("Browser notifications not supported.", "error");
  const perm = await Notification.requestPermission();
  toast(`Desktop notifications: ${perm}`, perm === "granted" ? "success" : "info");
};

/**
 * Resolves the root cause of "Missing or insufficient permissions" in Web Messaging:
 * - Owner accounts often exist in `admins/{uid}` with `{ owner: true }` claim WITHOUT
 *   having an APPROVED `users/{uid}` document — causing `isApprovedUser()` rules to deny
 *   every DM, group, status, call, and publicProfiles read/write!
 * - Automatically self-initializes & approves the Owner's own `users/{uid}` +
 *   `publicProfiles/{uid}` strictly within existing Firestore Security Rules.
 */
async function ensureChatAccess(user) {
  let tokenResult = null;
  try {
    tokenResult = await user.getIdTokenResult(true);
  } catch {}
  const email = String(user.email || "").toLowerCase();
  isVerifiedOwner = tokenResult?.claims?.owner === true && email === AUTHORIZED_OWNER_EMAIL && user.emailVerified === true;

  let uSnap = null;
  try {
    uSnap = await getDoc(doc(db, "users", user.uid));
  } catch (err) {
    recordPermError("users", "Load Profile", err);
    return { ok: false, reason: humanPermError("Load Profile", err) };
  }

  // Auto-heal Owner profile so Owner can use Web Messaging without permission errors
  if (isVerifiedOwner) {
    const baseName = String(uSnap?.data()?.displayName || user.displayName || "CodeBihin Owner").trim().slice(0, 80) || "CodeBihin Owner";
    if (!uSnap.exists()) {
      let expectedStatus = "PENDING_APPROVAL";
      let regEnabled = true;
      try {
        const sSnap = await getDoc(doc(db, "systemSettings", "global"));
        if (sSnap.exists()) {
          regEnabled = sSnap.data().registrationEnabled !== false;
          expectedStatus = sSnap.data().requireApproval === false ? "APPROVED" : "PENDING_APPROVAL";
        }
      } catch {}
      if (!regEnabled) {
        return { ok: false, reason: "Owner profile is missing in users/. Temporarily turn Registration Availability ON in System Settings, reload chat, then turn it back OFF." };
      }
      await setDoc(doc(db, "users", user.uid), {
        uid: user.uid,
        displayName: baseName,
        email,
        emailVerified: true,
        phoneVerified: false,
        accountStatus: expectedStatus,
        online: true,
        lastSeenMs: Date.now(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await updateDoc(doc(db, "users", user.uid), {
        accountStatus: "APPROVED",
        approvedByUid: user.uid,
        approvedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, "publicProfiles", user.uid), {
        uid: user.uid, displayName: baseName, accountStatus: "APPROVED",
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      }, { merge: true });
      uSnap = await getDoc(doc(db, "users", user.uid));
      toast("Owner chat profile initialized & approved!", "success");
    } else if (uSnap.data()?.accountStatus !== "APPROVED") {
      await updateDoc(doc(db, "users", user.uid), {
        accountStatus: "APPROVED",
        approvedByUid: user.uid,
        approvedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, "publicProfiles", user.uid), {
        uid: user.uid, displayName: baseName, accountStatus: "APPROVED",
        updatedAt: serverTimestamp(),
      }, { merge: true });
      uSnap = await getDoc(doc(db, "users", user.uid));
      toast("Owner chat profile auto-approved!", "success");
    }
    recordPermError("users", "", null);
    return { ok: true, profile: uSnap.data() };
  }

  // Regular user strict check
  if (!uSnap.exists()) {
    return { ok: false, reason: "Account profile not found. Complete registration in the CodeBihin Android app or ask the Owner to add your profile." };
  }
  const data = uSnap.data();
  if (data.accountStatus !== "APPROVED") {
    return { ok: false, reason: `Account status is ${data.accountStatus || "PENDING_APPROVAL"}. Only APPROVED accounts can use Web Messaging.` };
  }
  recordPermError("users", "", null);
  return { ok: true, profile: data };
}

async function refreshAccessAndReconnect() {
  if (!currentUser) return;
  permErrors.clear();
  paintPermStatus();
  try {
    const res = await ensureChatAccess(currentUser);
    if (!res.ok) {
      recordPermError("access", "Access", new Error(res.reason));
      toast(res.reason, "error");
      return;
    }
    myProfile = res.profile;
    $("rail-user-name").textContent = myProfile?.displayName || currentUser.email || "User";
    startListeners();
    if (activeChat) openChat(activeChat);
    toast("Permissions refreshed & reconnected!", "success");
  } catch (err) {
    recordPermError("refresh", "Refresh Access", err);
    toast(humanPermError("Refresh Access", err), "error");
  }
}

$("perm-pill").onclick = refreshAccessAndReconnect;
$("btn-perm-fix").onclick = refreshAccessAndReconnect;

// 3. Auth State
onAuthStateChanged(auth, async (user) => {
  currentUser = user;
  permErrors.clear();
  if (!user) {
    [unsubConvs, unsubGroups, unsubMessages, unsubStatuses, unsubCallsIn, unsubCallsOut].forEach((u) => u && u());
    $("app-view").classList.add("hidden");
    if (!settings.maintenanceMode) $("login-view").classList.remove("hidden");
    paintPermStatus();
    return;
  }

  try {
    const res = await ensureChatAccess(user);
    if (!res.ok) {
      $("login-err").textContent = res.reason;
      $("login-err").classList.remove("hidden");
      await signOut(auth);
      return;
    }
    myProfile = res.profile || { displayName: user.displayName || user.email, accountStatus: "APPROVED" };
    $("rail-user-name").textContent = myProfile.displayName || user.email || "User";
    $("login-view").classList.add("hidden");
    if (!settings.maintenanceMode) $("app-view").classList.remove("hidden");
    paintPermStatus();
    startListeners();
  } catch (err) {
    $("login-err").textContent = humanPermError("Sign-in verification", err);
    $("login-err").classList.remove("hidden");
    toast(humanPermError("Sign-in verification", err), "error");
  }
});

function startListeners() {
  [unsubConvs, unsubGroups, unsubStatuses, unsubCallsIn, unsubCallsOut].forEach((u) => u && u());

  unsubConvs = onSnapshot(
    query(collection(db, "conversations"), where("participants", "array-contains", currentUser.uid)),
    (snap) => {
      recordPermError("convs", "", null);
      conversations = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter((c) => c.participantInfo?.[currentUser.uid]?.deleted !== true)
        .sort((a, b) => (b.lastMessageAtMs || 0) - (a.lastMessageAtMs || 0));
      const totalUnread = conversations.reduce((sum, c) => sum + (Number(c.participantInfo?.[currentUser.uid]?.unreadCount) || 0), 0);
      const badge = $("unread-badge");
      if (badge) {
        badge.textContent = totalUnread > 99 ? "99+" : String(totalUnread);
        badge.classList.toggle("hidden", totalUnread <= 0);
      }
      if (activeTab === "chats") renderList();
    },
    (err) => recordPermError("convs", "Chats", err)
  );

  unsubGroups = onSnapshot(
    query(collection(db, "groups"), where("memberIds", "array-contains", currentUser.uid)),
    (snap) => {
      recordPermError("groups", "", null);
      groups = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter((g) => g.deleted !== true)
        .sort((a, b) => (b.lastMessageAtMs || 0) - (a.lastMessageAtMs || 0));
      if (activeTab === "groups") renderList();
    },
    (err) => recordPermError("groups", "Groups", err)
  );

  let statusOwn = [];
  let statusShared = [];
  const mergeStatuses = () => {
    const now = Date.now();
    const map = new Map();
    [...statusOwn, ...statusShared].forEach((s) => {
      if (s.deleted !== true && (!s.expiresAtMs || s.expiresAtMs > now)) map.set(s.id, s);
    });
    statuses = [...map.values()].sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
    const hasUnviewed = statuses.some((s) => s.uid !== currentUser.uid && !viewedStatusIds.has(s.id));
    $("status-dot").classList.toggle("hidden", !hasUnviewed);
    if (activeTab === "status") renderList();
  };
  const unsubStOwn = onSnapshot(
    query(collection(db, "statuses"), where("uid", "==", currentUser.uid)),
    (snap) => {
      recordPermError("statuses", "", null);
      statusOwn = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      mergeStatuses();
    },
    (err) => recordPermError("statuses", "Status", err)
  );
  const unsubStShared = onSnapshot(
    collection(db, "statusInbox", currentUser.uid, "items"),
    (snap) => {
      recordPermError("statuses", "", null);
      statusShared = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      mergeStatuses();
    },
    (err) => recordPermError("statuses", "Status", err)
  );
  unsubStatuses = () => { unsubStOwn(); unsubStShared(); };

  let callsIn = [];
  let callsOut = [];
  const mergeCalls = () => {
    const map = new Map();
    [...callsIn, ...callsOut].forEach((c) => map.set(c.id, c));
    callHistory = [...map.values()].sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
    if (activeTab === "calls") renderList();
  };

  unsubCallsIn = onSnapshot(
    query(collection(db, "calls"), where("calleeUid", "==", currentUser.uid)),
    (snap) => {
      recordPermError("callsIn", "", null);
      callsIn = snap.docs.map((d) => ({ id: d.id, dir: "IN", ...d.data() }));
      mergeCalls();
      const ringing = callsIn.find((c) => c.status === "RINGING");
      if (ringing && !activeCallId) {
        showDesktopNotif("Incoming CodeBihin Call", `${ringing.callerName || "User"} is calling…`);
        openCallScreen({ callId: ringing.id, peerUid: ringing.callerUid, peerName: ringing.callerName || "User", isVideo: !!ringing.isVideo, isIncoming: true });
      }
    },
    (err) => recordPermError("callsIn", "Incoming Calls", err)
  );

  unsubCallsOut = onSnapshot(
    query(collection(db, "calls"), where("callerUid", "==", currentUser.uid)),
    (snap) => {
      recordPermError("callsOut", "", null);
      callsOut = snap.docs.map((d) => ({ id: d.id, dir: "OUT", ...d.data() }));
      mergeCalls();
    },
    (err) => recordPermError("callsOut", "Outgoing Calls", err)
  );

  startWebWalkiePolling();
}

// 4. Left List Pane Renderer
function renderList() {
  const q = $("list-search").value.trim().toLowerCase();
  const listEl = $("chat-list");

  if (activeTab === "status") {
    $("pane-heading").textContent = "Status";
    $("pane-cta").textContent = "+ Post";
    const mine = statuses.filter((s) => s.uid === currentUser.uid);
    const others = statuses.filter((s) => s.uid !== currentUser.uid);
    const byUser = new Map();
    others.forEach((s) => {
      if (q && !String(s.displayName || "").toLowerCase().includes(q)) return;
      if (!byUser.has(s.uid)) byUser.set(s.uid, []);
      byUser.get(s.uid).push(s);
    });
    let html = `
      <div class="chat-row" id="my-status-row">
        <div class="avatar ${mine.length ? "status-ring" : ""}">${esc((myProfile?.displayName || "M").slice(0, 1).toUpperCase())}</div>
        <div class="row-meta">
          <div class="row-name">My Status</div>
          <div class="row-sub">${mine.length ? `${mine.length} active update(s) • Tap to view` : "Tap + Post to share text or photo"}</div>
        </div>
      </div>
      <div style="padding:10px 14px 4px;font-size:10.5px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:0.06em">Recent Updates (24h)</div>
    `;
    if (!byUser.size) {
      html += `<div style="padding:26px 18px;text-align:center;color:var(--muted);font-size:13px">No recent status updates yet.</div>`;
    } else {
      for (const [uid, items] of byUser.entries()) {
        const unviewed = items.some((x) => !viewedStatusIds.has(x.id));
        const name = items[0].displayName || "CodeBihin User";
        html += `
          <div class="chat-row" data-status-uid="${esc(uid)}">
            <div class="avatar ${unviewed ? "status-ring" : ""}">${esc(name.slice(0, 1).toUpperCase())}</div>
            <div class="row-meta">
              <div class="row-name">${esc(name)}</div>
              <div class="row-sub">${items.length} update(s) • ${fmtTime(items[0].createdAtMs)}</div>
            </div>
          </div>`;
      }
    }
    listEl.innerHTML = html;
    $("my-status-row").onclick = () => (mine.length ? openStoryViewer(mine) : openPostStatusModal());
    listEl.querySelectorAll("[data-status-uid]").forEach((row) => {
      row.onclick = () => openStoryViewer(byUser.get(row.dataset.statusUid) || []);
    });
    return;
  }

  if (activeTab === "calls") {
    $("pane-heading").textContent = "Calls";
    $("pane-cta").textContent = "+ Call";
    const items = callHistory.filter((c) => !q || `${c.callerName} ${c.calleeName}`.toLowerCase().includes(q));
    listEl.innerHTML = items.length
      ? items.map((c) => {
        const isOut = c.callerUid === currentUser.uid;
        const peerName = isOut ? (c.calleeName || "User") : (c.callerName || "User");
        const peerUid = isOut ? c.calleeUid : c.callerUid;
        return `
          <div class="chat-row" data-call-uid="${esc(peerUid)}" data-call-name="${esc(peerName)}" data-call-video="${c.isVideo ? "1" : "0"}">
            <div class="avatar">${c.isVideo ? "🎥" : "📞"}</div>
            <div class="row-meta">
              <div class="row-name">${esc(peerName)}</div>
              <div class="row-sub">${isOut ? "↗ Outgoing" : "↙ Incoming"} • ${esc(c.status || "ENDED")} • ${fmtDateShort(c.createdAtMs)}</div>
            </div>
            <button class="icon-btn" style="width:32px;height:32px;font-size:13px" title="Call Back">${c.isVideo ? "🎥" : "📞"}</button>
          </div>`;
      }).join("")
      : `<div style="padding:28px 18px;text-align:center;color:var(--muted);font-size:13px">No calls yet. Start a voice or video call from any chat!</div>`;
    listEl.querySelectorAll("[data-call-uid]").forEach((row) => {
      row.onclick = () => startOutgoingCall(row.dataset.callUid, row.dataset.callName, row.dataset.callVideo === "1");
    });
    return;
  }

  if (activeTab === "groups") {
    $("pane-heading").textContent = "Groups";
    $("pane-cta").textContent = "+ Group";
    const items = groups.filter((g) => !q || String(g.name || "").toLowerCase().includes(q));
    listEl.innerHTML = items.length
      ? items.map((g) => `
        <div class="chat-row ${activeChat?.kind === "group" && activeChat.id === g.id ? "active" : ""}" data-kind="group" data-id="${esc(g.id)}">
          <div class="avatar">${esc((g.name || "G").slice(0, 1).toUpperCase())}</div>
          <div class="row-meta">
            <div class="row-name">${esc(g.name)}</div>
            <div class="row-sub">${g.memberCount || 1} members • ${esc(g.lastMessagePreview || "Open group")}</div>
          </div>
          <span class="bubble-meta">${fmtTime(g.lastMessageAtMs)}</span>
        </div>`).join("")
      : `<div style="padding:28px 18px;text-align:center;color:var(--muted);font-size:13px">No groups yet. Click <b>+ Group</b>!</div>`;
  } else {
    $("pane-heading").textContent = "Chats";
    $("pane-cta").textContent = "+ New";
    const items = conversations.filter((c) => {
      const peerUid = (c.participants || []).find((u) => u !== currentUser.uid);
      const name = c.participantInfo?.[peerUid]?.displayName || "User";
      return !q || name.toLowerCase().includes(q) || String(c.lastMessageText || "").toLowerCase().includes(q);
    });
    listEl.innerHTML = items.length
      ? items.map((c) => {
        const peerUid = (c.participants || []).find((u) => u !== currentUser.uid);
        const name = c.participantInfo?.[peerUid]?.displayName || "CodeBihin User";
        const unread = c.participantInfo?.[currentUser.uid]?.unreadCount || 0;
        return `
          <div class="chat-row ${activeChat?.kind === "dm" && activeChat.id === c.id ? "active" : ""}" data-kind="dm" data-id="${esc(c.id)}" data-peer="${esc(peerUid)}" data-name="${esc(name)}">
            <div class="avatar">${esc(name.slice(0, 1).toUpperCase())}</div>
            <div class="row-meta">
              <div class="row-name">${esc(name)}</div>
              <div class="row-sub">${esc(c.lastMessageText || "Tap to start messaging")}</div>
            </div>
            <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px">
              <span class="bubble-meta">${fmtTime(c.lastMessageAtMs)}</span>
              ${unread > 0 ? `<span class="row-badge">${unread > 99 ? "99+" : unread}</span>` : ""}
            </div>
          </div>`;
      }).join("")
      : `<div style="padding:28px 18px;text-align:center;color:var(--muted);font-size:13px">No chats yet. Click <b>+ New</b>!</div>`;
  }

  listEl.querySelectorAll(".chat-row[data-kind]").forEach((row) => {
    row.onclick = () => {
      if (row.dataset.kind === "group") {
        const g = groups.find((x) => x.id === row.dataset.id);
        if (g) openChat({ kind: "group", id: g.id, title: g.name, sub: `${g.memberCount || 1} members` });
      } else {
        openChat({ kind: "dm", id: row.dataset.id, title: row.dataset.name, peerUid: row.dataset.peer, sub: "Direct conversation" });
      }
    };
  });
}

// 5. Chat & Messages
function openChat(target) {
  activeChat = target;
  seenMsgIds = new Set();
  $("walkie-view")?.classList.add("hidden");
  $("messages")?.classList.remove("hidden");
  $("app-view").classList.add("chat-open");
  $("btn-mobile-back").classList.remove("hidden");
  $("btn-msg-search").classList.remove("hidden");
  $("active-avatar").textContent = (target.title || "C").slice(0, 1).toUpperCase();
  $("active-title").textContent = target.title;
  $("active-sub").textContent = target.sub || "";
  const acctStatus = String(myProfile?.accountStatus || "APPROVED").toUpperCase();
  const isAcctBlocked = ["SUSPENDED", "BLOCKED", "REJECTED", "PENDING_APPROVAL"].includes(acctStatus);
  const blockReason = isAcctBlocked
    ? `Your account is ${acctStatus.replace(/_/g, " ")}. You cannot send messages.`
    : (settings.messagingEnabled === false ? "Messaging is temporarily paused by administration." : "");

  if (!blockReason && target.kind === "group") {
    getDoc(doc(db, "groups", target.id, "members", currentUser.uid)).then((mSnap) => {
      const md = mSnap.data();
      if (md && (md.restricted === true || md.role === "RESTRICTED")) {
        $("composer").classList.add("hidden");
        $("app-notice").textContent = "You are suspended in this group and cannot send messages.";
        $("app-notice").classList.remove("hidden");
      }
    }).catch(() => {});
  }

  if (!blockReason && target.kind === "dm" && target.peerUid) {
    const pairKey = [currentUser.uid, target.peerUid].sort().join("_");
    Promise.all([
      getDoc(doc(db, "userBlocks", `${currentUser.uid}_${target.peerUid}`)).catch(() => null),
      getDoc(doc(db, "userBlocks", `${target.peerUid}_${currentUser.uid}`)).catch(() => null),
      getDoc(doc(db, "adminContactRestrictions", pairKey)).catch(() => null),
    ]).then(([myB, peerB, admR]) => {
      if (activeChat?.id !== target.id) return;
      const bMe = myB?.exists?.() && myB.data()?.active === true;
      const bPeer = peerB?.exists?.() && peerB.data()?.active === true;
      const aRes = admR?.exists?.() && admR.data()?.active === true;
      if (bMe || bPeer || aRes) {
        $("composer").classList.add("hidden");
        $("btn-call-audio").classList.add("hidden");
        $("btn-call-video").classList.add("hidden");
        $("app-notice").textContent = aRes
          ? "Communication between these accounts is restricted by administration."
          : bPeer
          ? `You are blocked by ${target.title}. Message sending and calling are locked.`
          : `You blocked ${target.title}. Unblock to resume messages and calls.`;
        $("app-notice").classList.remove("hidden");
      }
    }).catch(() => {});
  }

  $("composer").classList.toggle("hidden", !!blockReason);
  if (blockReason) {
    $("app-notice").textContent = blockReason;
    $("app-notice").classList.remove("hidden");
  } else if (!settings.appNotice) {
    $("app-notice").classList.add("hidden");
  }
  $("btn-clear-chat").classList.toggle("hidden", target.kind !== "dm");
  $("btn-group-info").classList.toggle("hidden", target.kind !== "group");
  const showCall = target.kind === "dm" && settings.callingEnabled !== false;
  $("btn-call-audio").classList.toggle("hidden", !showCall);
  $("btn-call-video").classList.toggle("hidden", !showCall);

  renderList();
  if (unsubMessages) unsubMessages();
  const msgCol = target.kind === "group"
    ? collection(db, "groups", target.id, "messages")
    : collection(db, "conversations", target.id, "messages");

  unsubMessages = onSnapshot(
    query(msgCol, orderBy("createdAtMs", "asc"), limitToLast(150)),
    (snap) => {
      recordPermError("msgs", "", null);
      const msgs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const isInitial = seenMsgIds.size === 0;
      msgs.forEach((m) => {
        const sender = m.senderUid || m.senderId;
        if (!isInitial && !seenMsgIds.has(m.id) && sender !== currentUser.uid) {
          showDesktopNotif(target.title, m.text || "New message");
        }
        seenMsgIds.add(m.id);
      });
      lastMessages = msgs;
      renderMessages(msgs);
    },
    (err) => {
      recordPermError("msgs", "Messages", err);
      $("messages").innerHTML = `<div class="empty-chat"><p style="color:#dc2626;font-weight:600">${esc(humanPermError("Load Messages", err))}</p></div>`;
    }
  );

  if (target.kind === "dm") {
    updateDoc(doc(db, "conversations", target.id), { [`participantInfo.${currentUser.uid}.unreadCount`]: 0 }).catch(() => {});
  }
}

function renderMessages(msgs) {
  const filter = ($("msg-search-input").value || "").trim().toLowerCase();
  const shown = filter ? msgs.filter((m) => String(m.text || "").toLowerCase().includes(filter)) : msgs;
  const el = $("messages");
  if (!shown.length) {
    el.innerHTML = `<div class="empty-chat"><p>${filter ? "No matching messages." : "No messages yet. Say hello! 👋"}</p></div>`;
    return;
  }
  el.innerHTML = shown.map((m) => {
    const isMine = (m.senderUid || m.senderId) === currentUser.uid;
    const type = m.messageType || "TEXT";
    const senderLabel = activeChat?.kind === "group" && !isMine ? `<div class="bubble-sender">${esc(m.senderName || "Member")}</div>` : "";
    const reacts = m.reactions && Object.keys(m.reactions).length ? `<div style="font-size:12px;margin-top:2px">${Object.values(m.reactions).map((v) => esc(v)).join(" ")}</div>` : "";
    const groupActions = activeChat?.kind === "group" && !m.deletedForEveryone
      ? `<span class="react-bar"><button data-react="👍" data-mid="${esc(m.id)}">👍</button><button data-react="❤️" data-mid="${esc(m.id)}">❤️</button>${isMine ? `<button data-del="${esc(m.id)}" title="Delete">🗑️</button>` : ""}</span>`
      : "";
    if (type === "STICKER" && m.mediaUrl && String(m.mediaUrl).startsWith("https://fonts.gstatic.com/s/e/notoemoji/")) {
      return `
        <div class="bubble-wrap ${isMine ? "mine" : "theirs"}">
          ${senderLabel}
          <img src="${esc(m.mediaUrl)}" alt="${esc(m.text || "Sticker")}" style="width:128px;height:128px;object-fit:contain;background:transparent" />
          ${reacts}
          <div class="bubble-meta">${fmtTime(m.createdAtMs)} ${isMine && m.status === "READ" ? "✓✓" : isMine ? "✓" : ""} ${groupActions}</div>
        </div>`;
    }
    let body = esc(m.text || "");
    if (type === "IMAGE" && m.mediaUrl) {
      body = `<div>${esc(m.text || "Photo")}</div><a href="${esc(m.mediaUrl)}" target="_blank" rel="noopener"><img src="${esc(m.mediaUrl)}" alt="Photo" /></a>`;
    } else if (type === "AUDIO" && m.mediaUrl) {
      body = `<div>🎤 Voice Note</div><audio controls src="${esc(m.mediaUrl)}"></audio>`;
    } else if (type === "FILE" && m.mediaUrl) {
      body = `📎 <a href="${esc(m.mediaUrl)}" target="_blank" rel="noopener">${esc(m.mediaName || m.text || "Download file")}</a>`;
    } else if (type === "LOCATION" && m.mediaUrl) {
      body = `📍 <a href="${esc(m.mediaUrl)}" target="_blank" rel="noopener">${esc(m.text || "Open Live Location")}</a>`;
    }
    return `
      <div class="bubble-wrap ${isMine ? "mine" : "theirs"}">
        <div class="bubble">${senderLabel}${body}</div>
        ${reacts}
        <div class="bubble-meta">${fmtTime(m.createdAtMs)} ${isMine && m.status === "READ" ? "✓✓" : isMine ? "✓" : ""} ${groupActions}</div>
      </div>`;
  }).join("");
  el.scrollTop = el.scrollHeight;

  el.querySelectorAll("[data-react]").forEach((b) => {
    b.onclick = async () => {
      const m = msgs.find((x) => x.id === b.dataset.mid);
      if (!m) return;
      const next = { ...(m.reactions || {}) };
      if (next[currentUser.uid] === b.dataset.react) delete next[currentUser.uid];
      else next[currentUser.uid] = b.dataset.react;
      try {
        await updateDoc(doc(db, "groups", activeChat.id, "messages", m.id), { reactions: next });
      } catch (err) { toast(humanPermError("Reaction", err), "error"); }
    };
  });
  el.querySelectorAll("[data-del]").forEach((b) => {
    b.onclick = async () => {
      try {
        await updateDoc(doc(db, "groups", activeChat.id, "messages", b.dataset.del), {
          deletedForEveryone: true, text: "This message was deleted", mediaUrl: "", latitude: null, longitude: null,
        });
      } catch (err) { toast(humanPermError("Delete message", err), "error"); }
    };
  });
}

async function ensureDmConversationDoc(convId, peerUid, peerName) {
  const ref = doc(db, "conversations", convId);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    const mySafe = String(myProfile?.displayName || currentUser.displayName || "User").slice(0, 80);
    const peerSafe = String(peerName || "CodeBihin User").slice(0, 80);
    await setDoc(ref, {
      conversationId: convId,
      participants: [currentUser.uid, peerUid].sort(),
      type: "direct",
      hasMessages: false,
      lastMessageText: "",
      lastSenderUid: "",
      lastMessageAtMs: 0,
      participantInfo: {
        [currentUser.uid]: { displayName: mySafe, unreadCount: 0, clearedAtMs: 0, deleted: false },
        [peerUid]: { displayName: peerSafe, unreadCount: 0, clearedAtMs: 0, deleted: false },
      },
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
}

async function sendMessagePayload({ text, messageType = "TEXT", mediaUrl = "", mediaName = "", latitude = null, longitude = null }) {
  if (!activeChat || !currentUser) return;
  const now = Date.now();
  const clean = String(text || "").trim() || (mediaName || "Attachment");
  const myName = String(myProfile?.displayName || currentUser.displayName || "User").slice(0, 80);

  if (activeChat.kind === "group") {
    const payload = {
      senderId: currentUser.uid, senderName: myName, messageType, text: clean, mediaUrl,
      replyToId: "", replyToText: "", reactions: {}, pinned: false, edited: false, deletedForEveryone: false,
      status: "SENT", createdAtMs: now,
    };
    if (latitude != null && longitude != null) { payload.latitude = latitude; payload.longitude = longitude; }
    await addDoc(collection(db, "groups", activeChat.id, "messages"), payload);
    await updateDoc(doc(db, "groups", activeChat.id), {
      lastMessagePreview: clean.slice(0, 80), lastSenderName: myName, lastMessageAtMs: now, updatedAt: serverTimestamp(),
    }).catch(() => {});
  } else {
    await ensureDmConversationDoc(activeChat.id, activeChat.peerUid, activeChat.title);
    const ref = doc(collection(db, "conversations", activeChat.id, "messages"));
    const payload = {
      messageId: ref.id, conversationId: activeChat.id, senderUid: currentUser.uid, recipientUid: activeChat.peerUid,
      text: clean.slice(0, 4000), messageType, status: "DELIVERED", readBy: [currentUser.uid], createdAt: serverTimestamp(), createdAtMs: now,
    };
    if (mediaUrl) payload.mediaUrl = mediaUrl;
    if (mediaName) payload.mediaName = mediaName;
    if (latitude != null && longitude != null) { payload.latitude = latitude; payload.longitude = longitude; payload.isLiveLocation = true; }
    await setDoc(ref, payload);
    // Update conversation preview (fallback gracefully if peerInfo update is constrained)
    try {
      await updateDoc(doc(db, "conversations", activeChat.id), {
        hasMessages: true, lastMessageText: clean.slice(0, 120), lastSenderUid: currentUser.uid,
        lastMessageAt: serverTimestamp(), lastMessageAtMs: now, updatedAt: serverTimestamp(),
        [`participantInfo.${currentUser.uid}.unreadCount`]: 0,
        [`participantInfo.${currentUser.uid}.deleted`]: false,
        [`participantInfo.${activeChat.peerUid}.deleted`]: false,
        [`participantInfo.${activeChat.peerUid}.unreadCount`]: increment(1),
      });
    } catch {
      await updateDoc(doc(db, "conversations", activeChat.id), {
        hasMessages: true, lastMessageText: clean.slice(0, 120), lastSenderUid: currentUser.uid,
        lastMessageAt: serverTimestamp(), lastMessageAtMs: now, updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  }
}

$("composer").addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = $("msg-input").value.trim();
  if (!text) return;
  $("msg-input").value = "";
  try {
    await sendMessagePayload({ text });
  } catch (err) {
    $("msg-input").value = text;
    recordPermError("send", "Send Message", err);
    toast(humanPermError("Send Message", err), "error");
  }
});

// Media, Files & Voice Notes via Supabase + Firestore mediaFiles registry
async function registerMediaInFirebase(up, bucket, mimeType) {
  try {
    await addDoc(collection(db, "mediaFiles"), {
      ownerUid: currentUser.uid, roomId: activeChat?.id || "status", fileName: up.name,
      supabaseBucket: bucket, objectPath: up.path, publicUrl: up.publicUrl,
      mimeType: mimeType || "application/octet-stream", sizeBytes: up.size || 0, createdAtMs: Date.now(),
    });
  } catch (e) { console.warn("mediaFiles:", e.message); }
}

$("btn-attach-img").onclick = () => $("pick-image").click();
$("btn-attach-file").onclick = () => $("pick-file").click();
$("pick-image").onchange = async (e) => {
  const file = e.target.files?.[0]; e.target.value = "";
  if (!file || !activeChat) return;
  try {
    toast("Uploading photo…");
    const up = await uploadToSupabase("chat-media", activeChat.id, file);
    await registerMediaInFirebase(up, "chat-media", file.type);
    await sendMessagePayload({ text: file.name || "Photo", messageType: "IMAGE", mediaUrl: up.publicUrl, mediaName: up.name });
    toast("Photo sent!", "success");
  } catch (err) { toast(humanPermError("Photo upload", err), "error"); }
};
$("pick-file").onchange = async (e) => {
  const file = e.target.files?.[0]; e.target.value = "";
  if (!file || !activeChat) return;
  try {
    toast("Uploading file…");
    const up = await uploadToSupabase("chat-files", activeChat.id, file);
    await registerMediaInFirebase(up, "chat-files", file.type);
    await sendMessagePayload({ text: `File: ${up.name}`, messageType: "FILE", mediaUrl: up.publicUrl, mediaName: up.name });
    toast("File sent!", "success");
  } catch (err) { toast(humanPermError("File upload", err), "error"); }
};

$("btn-voice-note").onclick = async () => {
  if (!activeChat) return;
  if (mediaRecorder && mediaRecorder.state === "recording") {
    mediaRecorder.stop();
    $("btn-voice-note").classList.remove("recording");
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    voiceChunks = [];
    mediaRecorder = new MediaRecorder(stream);
    mediaRecorder.ondataavailable = (ev) => voiceChunks.push(ev.data);
    mediaRecorder.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(voiceChunks, { type: "audio/webm" });
      const file = new File([blob], `voice_${Date.now()}.webm`, { type: "audio/webm" });
      try {
        toast("Sending voice note…");
        const up = await uploadToSupabase("chat-media", activeChat.id, file);
        await registerMediaInFirebase(up, "chat-media", "audio/webm");
        await sendMessagePayload({ text: "Voice note", messageType: "AUDIO", mediaUrl: up.publicUrl, mediaName: up.name });
        toast("Voice note sent!", "success");
      } catch (err) { toast(humanPermError("Voice note", err), "error"); }
    };
    mediaRecorder.start();
    $("btn-voice-note").classList.add("recording");
    toast("Recording voice note… tap mic again to send.");
  } catch (err) {
    toast("Microphone permission required: " + err.message, "error");
  }
};

$("btn-share-loc").onclick = () => {
  if (!activeChat || !navigator.geolocation) return toast("Geolocation unavailable.", "error");
  toast("Getting your location…");
  navigator.geolocation.getCurrentPosition(async (pos) => {
    const { latitude, longitude } = pos.coords;
    const mapsUrl = `https://maps.google.com/?q=${latitude},${longitude}`;
    try {
      await upsertLiveLocation({ roomId: activeChat.id, userId: currentUser.uid, displayName: myProfile?.displayName || "User", latitude, longitude });
      await sendMessagePayload({ text: `Live location (30m): ${mapsUrl}`, messageType: "LOCATION", mediaUrl: mapsUrl, latitude, longitude });
      toast("Live location shared!", "success");
    } catch (err) { toast(humanPermError("Live location", err), "error"); }
  }, (err) => toast("Location permission denied: " + err.message, "error"));
};

// 6. Smooth Full-Screen WebRTC Calling
async function acquireMedia(isVideo) {
  $("call-perm-badge").textContent = isVideo ? "🔒 Requesting Camera & Mic…" : "🔒 Requesting Microphone…";
  try {
    if (localStream) localStream.getTracks().forEach((t) => t.stop());
    localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: isVideo });
    $("call-perm-badge").textContent = isVideo ? "🟢 Camera & Mic Allowed" : "🟢 Microphone Allowed";
    $("call-retry-perm").classList.add("hidden");
    if (isVideo) {
      $("local-video").srcObject = localStream;
      $("local-video").classList.remove("hidden");
    }
    return true;
  } catch {
    $("call-perm-badge").textContent = "⚠️ Allow Mic/Cam in browser settings";
    $("call-retry-perm").classList.remove("hidden");
    return false;
  }
}

let activeCallMode = "VDO";
function buildVdoRoomUrl(callId, isVideo, label) {
  const clean = String(callId || "").replace(/[^a-zA-Z0-9]/g, "").slice(0, 28) || "room";
  const safeLabel = encodeURIComponent(String(label || "User").trim().slice(0, 24) || "User");
  const mode = isVideo ? "&quality=1&fps=24" : "&novideo&ad=1";
  return `https://vdo.ninja/?room=cb_${clean}&autostart&cleanoutput&label=${safeLabel}&meshcast=0&noap=0${mode}`;
}

function cleanupCall() {
  clearInterval(callTimerInt); callTimerInt = null; callSeconds = 0;
  if (unsubActiveCall) { unsubActiveCall(); unsubActiveCall = null; }
  unsubIce.forEach((u) => u && u()); unsubIce = [];
  if (pc) { try { pc.close(); } catch {} pc = null; }
  if (localStream) { localStream.getTracks().forEach((t) => t.stop()); localStream = null; }
  const vdoFrame = $("vdo-call-frame");
  if (vdoFrame) { vdoFrame.src = "about:blank"; vdoFrame.classList.add("hidden"); }
  activeCallId = null;
  isMicMuted = false; isCamOff = false;
  $("call-overlay").classList.add("hidden");
  $("call-overlay").classList.remove("minimized");
  $("remote-video").srcObject = null; $("remote-video").classList.add("hidden");
  $("local-video").srcObject = null; $("local-video").classList.add("hidden");
  $("call-timer").textContent = "";
  $("call-avatar-wrap").classList.remove("hidden");
  $("call-mute-btn").classList.remove("off");
  $("call-cam-btn").classList.remove("off");
}

function startCallTimer() {
  if (callTimerInt) return;
  callTimerInt = setInterval(() => {
    callSeconds++;
    const m = String(Math.floor(callSeconds / 60)).padStart(2, "0");
    const s = String(callSeconds % 60).padStart(2, "0");
    $("call-timer").textContent = `${m}:${s}`;
  }, 1000);
}

async function setupPeerConnection(callId, isCaller) {
  pc = new RTCPeerConnection(RTC_CFG);
  if (localStream) localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));
  const remoteStream = new MediaStream();
  pc.ontrack = (ev) => {
    ev.streams[0].getTracks().forEach((t) => remoteStream.addTrack(t));
    $("remote-video").srcObject = remoteStream;
    $("remote-video").classList.remove("hidden");
    $("call-avatar-wrap").classList.add("hidden");
  };
  pc.oniceconnectionstatechange = () => {
    if (!pc) return;
    const st = pc.iceConnectionState;
    if (st === "connected" || st === "completed") $("call-status-label").textContent = "Connected";
    else if (st === "disconnected") { $("call-status-label").textContent = "Reconnecting audio/video…"; try { pc.restartIce?.(); } catch {} }
    else if (st === "failed") { $("call-status-label").textContent = "Connection lost — retrying…"; try { pc.restartIce?.(); } catch {} }
  };
  const outCol = collection(db, "calls", callId, isCaller ? "offerCandidates" : "answerCandidates");
  const inCol = collection(db, "calls", callId, isCaller ? "answerCandidates" : "offerCandidates");
  pc.onicecandidate = (ev) => { if (ev.candidate) addDoc(outCol, ev.candidate.toJSON()).catch(() => {}); };
  unsubIce.push(onSnapshot(inCol, (snap) => {
    snap.docChanges().forEach((chg) => {
      if (chg.type === "added") pc?.addIceCandidate(new RTCIceCandidate(chg.doc.data())).catch(() => {});
    });
  }, () => {}));
}

function mountVdoFrame(callId, isVideo) {
  const vdoFrame = $("vdo-call-frame");
  if (!vdoFrame) return;
  activeCallMode = "VDO";
  $("remote-video").classList.add("hidden");
  $("local-video").classList.add("hidden");
  $("call-avatar-wrap").classList.add("hidden");
  vdoFrame.src = buildVdoRoomUrl(callId, isVideo, myProfile?.displayName || "User");
  vdoFrame.classList.remove("hidden");
  $("call-perm-badge").textContent = isVideo ? "🟢 Free HD Video (VDO.Ninja)" : "🟢 Free HD Voice (VDO.Ninja)";
  const modeBtn = $("call-mode-toggle");
  if (modeBtn) modeBtn.textContent = "⇄ Direct WebRTC";
  startCallTimer();
}

async function openCallScreen({ callId, peerUid, peerName, isVideo, isIncoming }) {
  activeCallId = callId;
  activeCallMode = "VDO";
  $("call-peer-name").textContent = peerName;
  $("call-avatar-letter").textContent = (peerName || "U").slice(0, 1).toUpperCase();
  $("call-id-pill").textContent = `ID: ${callId.slice(0, 8)}`;
  $("call-status-label").textContent = isIncoming ? "Incoming call…" : "Calling…";
  $("call-accept-btn").classList.toggle("hidden", !isIncoming);
  $("call-cam-btn").classList.toggle("hidden", !isVideo);
  $("call-overlay").classList.remove("hidden");
  $("vdo-call-frame")?.classList.add("hidden");
  const modeBtn = $("call-mode-toggle");
  if (modeBtn) {
    modeBtn.textContent = "⇄ Direct WebRTC";
    modeBtn.onclick = async () => {
      if (activeCallMode === "VDO") {
        const f = $("vdo-call-frame");
        if (f) { f.src = "about:blank"; f.classList.add("hidden"); }
        $("call-avatar-wrap").classList.remove("hidden");
        activeCallMode = "WEBRTC";
        modeBtn.textContent = "⚡ Free HD";
        await acquireMedia(isVideo);
        await setupPeerConnection(callId, !isIncoming);
      } else {
        if (pc) { try { pc.close(); } catch {} pc = null; }
        if (localStream) { localStream.getTracks().forEach((t) => t.stop()); localStream = null; }
        mountVdoFrame(callId, isVideo);
      }
    };
  }

  $("call-retry-perm").onclick = () => acquireMedia(isVideo);
  $("call-min-btn").onclick = () => $("call-overlay").classList.toggle("minimized");
  $("call-mute-btn").onclick = () => {
    isMicMuted = !isMicMuted;
    localStream?.getAudioTracks().forEach((t) => { t.enabled = !isMicMuted; });
    $("call-mute-btn").classList.toggle("off", isMicMuted);
    $("call-mute-btn").textContent = isMicMuted ? "🔇" : "🎤";
  };
  $("call-cam-btn").onclick = () => {
    isCamOff = !isCamOff;
    localStream?.getVideoTracks().forEach((t) => { t.enabled = !isCamOff; });
    $("call-cam-btn").classList.toggle("off", isCamOff);
    $("call-cam-btn").textContent = isCamOff ? "🚫" : "🎥";
  };
  $("call-screen-btn").onclick = async () => {
    if (!pc || !navigator.mediaDevices?.getDisplayMedia) return;
    try {
      const scr = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const track = scr.getVideoTracks()[0];
      const sender = pc.getSenders().find((s) => s.track?.kind === "video");
      if (sender) await sender.replaceTrack(track);
      else pc.addTrack(track, scr);
      $("local-video").srcObject = scr; $("local-video").classList.remove("hidden");
    } catch {}
  };
  let currentCallStatus = "RINGING";
  $("call-end-btn").onclick = async () => {
    const nextStatus = isIncoming && currentCallStatus === "RINGING" ? "REJECTED" : "ENDED";
    try {
      await updateDoc(doc(db, "calls", callId), { status: nextStatus, updatedAtMs: Date.now() });
    } catch (err) {
      toast(humanPermError("End Call", err), "error");
    }
    cleanupCall();
  };

  if (unsubActiveCall) unsubActiveCall();
  unsubActiveCall = onSnapshot(doc(db, "calls", callId), async (snap) => {
    const data = snap.data();
    if (!data) return;
    currentCallStatus = data.status || currentCallStatus;
    $("call-status-label").textContent = data.status === "CONNECTED" ? "Connected" : data.status;
    if (data.status === "CONNECTED") startCallTimer();
    if (["ENDED", "REJECTED", "CANCELLED", "MISSED", "BUSY"].includes(data.status)) { cleanupCall(); return; }
    if (!isIncoming && data.answer && pc && !pc.currentRemoteDescription) {
      await pc.setRemoteDescription(new RTCSessionDescription(data.answer)).catch(() => {});
    }
  }, () => {});

  if (isIncoming) {
    $("call-accept-btn").onclick = async () => {
      $("call-accept-btn").classList.add("hidden");
      currentCallStatus = "CONNECTED";
      await updateDoc(doc(db, "calls", callId), { status: "CONNECTED", updatedAtMs: Date.now() }).catch(() => {});
      mountVdoFrame(callId, isVideo);
    };
  } else {
    mountVdoFrame(callId, isVideo);
  }
}

async function startOutgoingCall(peerUid, peerName, isVideo) {
  try {
    const ref = doc(collection(db, "calls"));
    await setDoc(ref, {
      callId: ref.id, callerUid: currentUser.uid, callerName: myProfile?.displayName || "User",
      calleeUid: peerUid, calleeName: peerName, isVideo, status: "RINGING", createdAtMs: Date.now(),
    });
    openCallScreen({ callId: ref.id, peerUid, peerName, isVideo, isIncoming: false });
  } catch (err) {
    toast(humanPermError("Start Call", err), "error");
  }
}

$("btn-call-audio").onclick = () => activeChat?.kind === "dm" && startOutgoingCall(activeChat.peerUid, activeChat.title, false);
$("btn-call-video").onclick = () => activeChat?.kind === "dm" && startOutgoingCall(activeChat.peerUid, activeChat.title, true);

// 7. WhatsApp-Style Status Creator & Story Viewer
const BG_SWATCHES = ["linear-gradient(135deg,#0b4447,#19b5af)", "linear-gradient(135deg,#1d4ed8,#38bdf8)", "linear-gradient(135deg,#7c3aed,#ec4899)", "linear-gradient(135deg,#ea580c,#facc15)", "linear-gradient(135deg,#0f172a,#334155)"];
let previewAudioObj = null;
function stopMusicPreview() {
  if (previewAudioObj) {
    try { previewAudioObj.pause(); previewAudioObj.src = ""; } catch {}
    previewAudioObj = null;
  }
}

function openPostStatusModal() {
  stopMusicPreview();
  let chosenBg = BG_SWATCHES[0];
  let chosenMusic = null;
  let playingUrl = "";
  $("modal-title").textContent = "Post 24h Status (Text, Photo, Video & Music)";
  $("modal-body").innerHTML = `
    <div class="field"><label>Caption / Text Status</label><textarea id="st-text" rows="2" maxlength="300" placeholder="What's on your mind?"></textarea></div>
    <div class="swatch-row">${BG_SWATCHES.map((g, i) => `<div class="swatch ${i === 0 ? "active" : ""}" data-bg="${esc(g)}" style="background:${g}"></div>`).join("")}</div>
    <div class="field">
      <label>Add Music (Search, Preview &amp; Set Track)</label>
      <div style="display:flex;gap:6px">
        <input id="st-music-q" class="input" placeholder="Search song or artist…" />
        <button type="button" id="st-music-btn" class="btn btn-ghost" style="white-space:nowrap">🔍 Search</button>
      </div>
      <div id="st-music-picked" style="font-size:12px;color:var(--cyan-dark);font-weight:700;margin-top:4px"></div>
      <div id="st-music-results" style="display:grid;gap:5px;margin-top:6px;max-height:150px;overflow-y:auto"></div>
    </div>
    <button id="st-post-text" class="btn btn-primary" style="width:100%;margin-bottom:10px">Post Text Status</button>
    <hr style="border:none;border-top:1px solid var(--border);margin:8px 0" />
    <div class="field"><label>Or Photo Status (Supabase)</label><input id="st-photo" type="file" accept="image/*" class="input" /></div>
    <button id="st-post-photo" class="btn btn-ghost" style="width:100%;margin-bottom:8px">Upload Photo Status</button>
    <div class="field"><label>Or Video Status (Supabase, max 25 MB)</label><input id="st-video" type="file" accept="video/*" class="input" /></div>
    <button id="st-post-video" class="btn btn-ghost" style="width:100%">Upload Video Status</button>
  `;
  $("modal-bg").classList.remove("hidden");
  $("modal-body").querySelectorAll(".swatch").forEach((sw) => {
    sw.onclick = () => {
      $("modal-body").querySelectorAll(".swatch").forEach((x) => x.classList.remove("active"));
      sw.classList.add("active"); chosenBg = sw.dataset.bg;
    };
  });
  $("st-music-btn").onclick = async () => {
    const q = $("st-music-q").value.trim();
    if (q.length < 2) return toast("Type at least 2 letters to search music.", "error");
    const resEl = $("st-music-results");
    resEl.textContent = "Searching songs…";
    try {
      const r = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&entity=song&limit=8`);
      const json = await r.json();
      const tracks = (json.results || []).filter((t) => String(t.previewUrl || "").startsWith("https://"));
      if (!tracks.length) { resEl.textContent = "No songs found."; return; }
      resEl.innerHTML = tracks.map((t, idx) => `
        <div style="display:flex;align-items:center;gap:6px;background:#f8fafc;border:1px solid var(--border);border-radius:10px;padding:6px 8px">
          <button type="button" data-play-idx="${idx}" class="btn btn-ghost" style="padding:4px 8px;font-size:12px">▶</button>
          <div style="flex:1;min-width:0;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
            <strong>${esc(t.trackName)}</strong> — <span style="opacity:0.75">${esc(t.artistName)}</span>
          </div>
          <button type="button" data-track-idx="${idx}" class="btn btn-primary" style="padding:4px 9px;font-size:11px;white-space:nowrap">Set Track</button>
        </div>
      `).join("");
      resEl.querySelectorAll("[data-play-idx]").forEach((pbtn) => {
        pbtn.onclick = () => {
          const t = tracks[Number(pbtn.dataset.playIdx)];
          if (playingUrl === t.previewUrl) {
            stopMusicPreview();
            playingUrl = "";
            pbtn.textContent = "▶";
            return;
          }
          stopMusicPreview();
          resEl.querySelectorAll("[data-play-idx]").forEach((b) => { b.textContent = "▶"; });
          playingUrl = t.previewUrl;
          previewAudioObj = new Audio(t.previewUrl);
          previewAudioObj.play().catch(() => {});
          previewAudioObj.onended = () => { playingUrl = ""; pbtn.textContent = "▶"; };
          pbtn.textContent = "⏸";
        };
      });
      resEl.querySelectorAll("[data-track-idx]").forEach((btn) => {
        btn.onclick = () => {
          stopMusicPreview();
          playingUrl = "";
          const t = tracks[Number(btn.dataset.trackIdx)];
          chosenMusic = { musicTitle: t.trackName, musicArtist: t.artistName, musicUrl: t.previewUrl };
          $("st-music-picked").textContent = `Selected: 🎵 ${t.trackName} — ${t.artistName}`;
          resEl.innerHTML = "";
        };
      });
    } catch (err) {
      resEl.textContent = `Search failed: ${err.message}`;
    }
  };
  const postStatusWithInbox = async (payload) => {
    stopMusicPreview();
    const sRef = doc(collection(db, "statuses"));
    await setDoc(sRef, payload);
    const blocked = new Set();
    try {
      const bOut = await getDocs(query(collection(db, "userBlocks"), where("blockerUid", "==", currentUser.uid)));
      bOut.docs.forEach((d) => { if (d.data()?.active === true && d.data()?.blockedUid) blocked.add(d.data().blockedUid); });
    } catch {}
    try {
      const pSnap = await getDocs(query(collection(db, "publicProfiles"), where("accountStatus", "==", "APPROVED")));
      const targets = [...new Set(pSnap.docs.map((d) => d.id).filter((id) => id && id !== currentUser.uid && !blocked.has(id)))];
      await Promise.allSettled(
        targets.map((viewerUid) => setDoc(doc(db, "statusInbox", viewerUid, "items", sRef.id), payload))
      );
    } catch {}
  };
  const musicFields = () => chosenMusic || { musicTitle: "", musicArtist: "", musicUrl: "" };
  $("st-post-text").onclick = async () => {
    const text = $("st-text").value.trim();
    if (!text) return toast("Enter status text.", "error");
    try {
      const now = Date.now();
      await postStatusWithInbox({
        uid: currentUser.uid, displayName: myProfile?.displayName || "User", type: "TEXT",
        text, bgColor: chosenBg, mediaUrl: "", ...musicFields(), createdAtMs: now, expiresAtMs: now + 86400000,
      });
      $("modal-bg").classList.add("hidden");
      toast("Status posted!", "success");
    } catch (err) { toast(humanPermError("Post Status", err), "error"); }
  };
  $("st-post-photo").onclick = async () => {
    const file = $("st-photo").files?.[0];
    if (!file) return toast("Choose an image.", "error");
    try {
      toast("Uploading status photo…");
      const up = await uploadToSupabase("chat-media", `status_${currentUser.uid}`, file);
      await registerMediaInFirebase(up, "chat-media", file.type);
      const now = Date.now();
      await postStatusWithInbox({
        uid: currentUser.uid, displayName: myProfile?.displayName || "User", type: "IMAGE",
        text: $("st-text").value.trim(), bgColor: chosenBg, mediaUrl: up.publicUrl, ...musicFields(), createdAtMs: now, expiresAtMs: now + 86400000,
      });
      $("modal-bg").classList.add("hidden");
      toast("Photo status posted!", "success");
    } catch (err) { toast(humanPermError("Photo Status", err), "error"); }
  };
  $("st-post-video").onclick = async () => {
    const file = $("st-video").files?.[0];
    if (!file) return toast("Choose a video file.", "error");
    if (file.size > 25 * 1024 * 1024) return toast("Status video must be under 25 MB.", "error");
    try {
      toast("Uploading status video…");
      const up = await uploadToSupabase("chat-media", `status_${currentUser.uid}`, file);
      await registerMediaInFirebase(up, "chat-media", file.type || "video/mp4");
      const now = Date.now();
      await postStatusWithInbox({
        uid: currentUser.uid, displayName: myProfile?.displayName || "User", type: "VIDEO",
        text: $("st-text").value.trim(), bgColor: chosenBg, mediaUrl: up.publicUrl, ...musicFields(), createdAtMs: now, expiresAtMs: now + 86400000,
      });
      $("modal-bg").classList.add("hidden");
      toast("Video status posted!", "success");
    } catch (err) { toast(humanPermError("Video Status", err), "error"); }
  };
}

let activeStoryAudio = null;
function stopStoryAudio() {
  if (activeStoryAudio) {
    try { activeStoryAudio.pause(); activeStoryAudio.src = ""; } catch {}
    activeStoryAudio = null;
  }
}

function showStoryAt(idx) {
  clearInterval(storyTimer);
  stopStoryAudio();
  stopMusicPreview();
  if (idx >= storyQueue.length) { $("story-overlay").classList.add("hidden"); return; }
  storyIndex = idx;
  const s = storyQueue[idx];
  $("story-card").style.background = safeBg(s.bgColor);
  $("story-name").textContent = s.displayName || "User";
  $("story-avatar").textContent = (s.displayName || "U").slice(0, 1).toUpperCase();
  $("story-time").textContent = fmtTime(s.createdAtMs);
  const musicSuffix = s.musicTitle ? ` • 🎵 ${s.musicTitle}` : "";
  $("story-views").textContent = s.uid === currentUser.uid ? `👁️ … views${musicSuffix}` : musicSuffix.slice(3);
  if (s.uid === currentUser.uid) {
    getDocs(query(collection(db, "statuses", s.id, "viewers"), where("authorUid", "==", currentUser.uid)))
      .then((vs) => {
        if (storyQueue[storyIndex]?.id === s.id) {
          $("story-views").textContent = `👁️ ${vs.size} views${musicSuffix}`;
        }
      })
      .catch(() => {});
  }
  $("story-delete").classList.toggle("hidden", s.uid !== currentUser.uid);
  const captionOverlay = s.text ? `<div style="position:relative;z-index:2;background:${s.mediaUrl ? "rgba(0,0,0,0.48)" : "transparent"};padding:12px 16px;border-radius:14px">${esc(s.text)}</div>` : "";
  $("story-content").innerHTML = s.type === "VIDEO" && s.mediaUrl
    ? `<video src="${esc(s.mediaUrl)}" controls autoplay loop playsinline style="max-width:100%;max-height:62vh;border-radius:14px"></video>${captionOverlay}`
    : s.type === "IMAGE" && s.mediaUrl
    ? `<img src="${esc(s.mediaUrl)}" alt="Status" />${captionOverlay}`
    : `<div style="position:relative;z-index:2">${esc(s.text || "")}</div>`;
  if (s.musicUrl && String(s.musicUrl).startsWith("https://")) {
    activeStoryAudio = new Audio(s.musicUrl);
    activeStoryAudio.loop = true;
    activeStoryAudio.play().catch(() => {});
  }
  $("story-delete").onclick = async () => {
    try {
      stopStoryAudio();
      await updateDoc(doc(db, "statuses", s.id), { deleted: true });
      getDocs(query(collection(db, "publicProfiles"), where("accountStatus", "==", "APPROVED")))
        .then((pSnap) => Promise.allSettled(
          pSnap.docs.filter((d) => d.id && d.id !== currentUser.uid)
            .map((d) => deleteDoc(doc(db, "statusInbox", d.id, "items", s.id)))
        )).catch(() => {});
      $("story-overlay").classList.add("hidden");
      toast("Status deleted.", "success");
    } catch (err) { toast(humanPermError("Delete Status", err), "error"); }
  };
  if (s.uid !== currentUser.uid && !viewedStatusIds.has(s.id)) {
    viewedStatusIds.add(s.id);
    setDoc(doc(db, "statuses", s.id, "viewers", currentUser.uid), {
      viewerUid: currentUser.uid,
      authorUid: s.uid,
      viewedAtMs: Date.now(),
    }).catch(() => {});
  }
  let pct = 0;
  $("story-progress-fill").style.width = "0%";
  const stepMs = s.type === "VIDEO" ? 300 : 100;
  storyTimer = setInterval(() => {
    pct += 2;
    $("story-progress-fill").style.width = `${pct}%`;
    if (pct >= 100) showStoryAt(storyIndex + 1);
  }, stepMs);
}

function openStoryViewer(list) {
  storyQueue = list;
  $("story-overlay").classList.remove("hidden");
  showStoryAt(0);
}
$("story-close").onclick = () => { clearInterval(storyTimer); stopStoryAudio(); $("story-overlay").classList.add("hidden"); };
$("story-next").onclick = () => showStoryAt(storyIndex + 1);

// 8. Smooth Tab Glider Navigation & Modals
const TAB_ORDER = ["chats", "status", "groups", "calls", "walkie"];
function setTab(name) {
  activeTab = name;
  const idx = Math.max(0, TAB_ORDER.indexOf(name));
  TAB_ORDER.forEach((t) => { const el = $(`tab-${t}`); if (el) el.classList.toggle("active", t === name); });
  document.querySelectorAll(".seg-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  const glider = $("seg-glider");
  if (glider) glider.style.transform = `translateX(${idx * 100}%)`;

  const wView = $("walkie-view");
  const msgEl = $("messages");
  const compEl = $("composer");
  if (name === "walkie") {
    if (wView) wView.classList.remove("hidden");
    if (msgEl) msgEl.classList.add("hidden");
    if (compEl) compEl.classList.add("hidden");
    $("msg-search-bar")?.classList.add("hidden");
    $("btn-msg-search")?.classList.add("hidden");
    $("btn-group-info")?.classList.add("hidden");
    $("btn-call-audio")?.classList.add("hidden");
    $("btn-call-video")?.classList.add("hidden");
    $("btn-clear-chat")?.classList.add("hidden");
    $("active-avatar").textContent = "📻";
    $("active-title").textContent = "Walkie-Talkie Live";
    $("active-sub").textContent = "Push-to-Talk Radio • Synced with Android & Control Room";
    $("app-view")?.classList.add("chat-open");
    populateWalkieTargets();
    pollWebWalkie();
  } else {
    if (wView) wView.classList.add("hidden");
    if (msgEl) msgEl.classList.remove("hidden");
    if (activeChat && compEl) compEl.classList.remove("hidden");
  }
  closeMobileDrawer();
  renderList();
}
$("tab-chats").onclick = () => setTab("chats");
$("tab-status").onclick = () => setTab("status");
$("tab-groups").onclick = () => setTab("groups");
$("tab-calls").onclick = () => setTab("calls");
if ($("tab-walkie")) $("tab-walkie").onclick = () => setTab("walkie");
document.querySelectorAll(".seg-tab").forEach((btn) => { btn.onclick = () => setTab(btn.dataset.tab); });

$("list-search").oninput = renderList;
$("btn-mobile-back").onclick = () => $("app-view").classList.remove("chat-open");
$("modal-close").onclick = () => $("modal-bg").classList.add("hidden");
$("btn-msg-search").onclick = () => $("msg-search-bar").classList.toggle("hidden");
$("msg-search-close").onclick = () => { $("msg-search-bar").classList.add("hidden"); $("msg-search-input").value = ""; renderMessages(lastMessages); };
$("msg-search-input").oninput = () => renderMessages(lastMessages);

$("btn-clear-chat").onclick = async () => {
  if (!activeChat || activeChat.kind !== "dm") return;
  try {
    await updateDoc(doc(db, "conversations", activeChat.id), { [`participantInfo.${currentUser.uid}.clearedAtMs`]: Date.now(), [`participantInfo.${currentUser.uid}.unreadCount`]: 0 });
    $("messages").innerHTML = `<div class="empty-chat"><p>Chat cleared from your view.</p></div>`;
    toast("Chat cleared.", "success");
  } catch (err) { toast(humanPermError("Clear Chat", err), "error"); }
};

function syncNetBanner() {
  const bar = $("net-status-bar");
  if (!bar) return;
  bar.classList.toggle("hidden", navigator.onLine);
}
window.addEventListener("offline", syncNetBanner);
window.addEventListener("online", () => {
  syncNetBanner();
  if (currentUser) startListeners();
  if (activeChat) openChat(activeChat);
  if (pc && (pc.iceConnectionState === "disconnected" || pc.iceConnectionState === "failed")) {
    try { pc.restartIce?.(); } catch {}
  }
});
if ($("btn-net-retry")) {
  $("btn-net-retry").onclick = () => {
    syncNetBanner();
    if (currentUser) startListeners();
    if (activeChat) openChat(activeChat);
  };
}
syncNetBanner();

async function renderGroupInfoModal() {
  if (!activeChat || activeChat.kind !== "group") return;
  const gid = activeChat.id;
  $("modal-title").textContent = `${activeChat.title} • Group Info`;
  $("modal-body").innerHTML = "Loading group details…";
  $("modal-bg").classList.remove("hidden");

  let gSnap, mSnap;
  try {
    [gSnap, mSnap] = await Promise.all([
      getDoc(doc(db, "groups", gid)),
      getDocs(collection(db, "groups", gid, "members")),
    ]);
  } catch (err) {
    $("modal-body").innerHTML = `<div class="err">${esc(humanPermError("Load Group", err))}</div>`;
    return;
  }

  const gData = gSnap.data() || {};
  const members = mSnap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => {
    const rank = { OWNER: 0, ADMIN: 1, MODERATOR: 2, MEMBER: 3, RESTRICTED: 4 };
    return (rank[a.role] ?? 3) - (rank[b.role] ?? 3);
  });
  const me = members.find((m) => m.id === currentUser.uid || m.userId === currentUser.uid);
  const myRole = gData.ownerId === currentUser.uid ? "OWNER" : (me?.role || "MEMBER");
  const isOwnerRole = myRole === "OWNER" || isVerifiedOwner;
  const isAdmin = isOwnerRole || myRole === "ADMIN";
  const isMod = myRole === "MODERATOR";

  const roleBadge = (r, restricted) => {
    if (restricted || r === "RESTRICTED") return `<span style="background:#fee2e2;color:#991b1b;font-size:10px;padding:2px 7px;border-radius:99px;font-weight:700">Suspended</span>`;
    if (r === "OWNER") return `<span style="background:#d1fae5;color:#065f46;font-size:10px;padding:2px 7px;border-radius:99px;font-weight:700">Owner</span>`;
    if (r === "ADMIN") return `<span style="background:#ccfbf1;color:#115e59;font-size:10px;padding:2px 7px;border-radius:99px;font-weight:700">Group admin</span>`;
    if (r === "MODERATOR") return `<span style="background:#e0f2fe;color:#075985;font-size:10px;padding:2px 7px;border-radius:99px;font-weight:700">Moderator</span>`;
    return "";
  };

  $("modal-body").innerHTML = `
    <div style="font-size:12px;color:var(--muted);margin-bottom:10px">
      ${members.length} members • ${esc(gData.privacy || "PRIVATE")}
      ${gData.description ? `<div style="margin-top:3px;color:var(--text)">${esc(gData.description)}</div>` : ""}
    </div>
    ${isAdmin ? `
      <div style="display:flex;gap:8px;margin-bottom:10px;flex-wrap:wrap">
        <button id="g-add-member" class="btn btn-primary" style="flex:1;padding:8px">+ Add Member</button>
        <button id="g-copy-invite" class="btn btn-ghost" style="flex:1;padding:8px">🔗 Invite Link</button>
      </div>
    ` : ""}
    <div style="display:flex;gap:6px;margin-bottom:8px;flex-wrap:wrap">
      <button class="btn btn-ghost g-chip" data-f="ALL" style="padding:4px 10px;font-size:11px">All</button>
      <button class="btn btn-ghost g-chip" data-f="ADMINS" style="padding:4px 10px;font-size:11px">Admins</button>
      <button class="btn btn-ghost g-chip" data-f="MODS" style="padding:4px 10px;font-size:11px">Moderators</button>
      <button class="btn btn-ghost g-chip" data-f="RESTRICTED" style="padding:4px 10px;font-size:11px">Suspended</button>
    </div>
    <input id="g-mem-search" class="search-pill" placeholder="Search members…" style="margin-bottom:8px;width:100%" />
    <div id="g-mem-list" style="max-height:260px;overflow-y:auto"></div>
    <hr style="border:none;border-top:1px solid var(--border);margin:12px 0" />
    <div style="display:flex;flex-direction:column;gap:7px">
      <button id="g-exit" class="btn btn-ghost" style="color:#dc2626;text-align:left">↩ Exit Group</button>
      <button id="g-report" class="btn btn-ghost" style="color:#dc2626;text-align:left">👎 Report Group</button>
      ${isOwnerRole ? `<button id="g-delete" class="btn btn-danger">🗑 Delete Group (Owner)</button>` : ""}
    </div>
  `;

  const paintMembers = (filter = "ALL", q = "") => {
    const filtered = members.filter((m) => {
      const fOk = filter === "ALL" ? true
        : filter === "ADMINS" ? (m.role === "OWNER" || m.role === "ADMIN")
        : filter === "MODS" ? m.role === "MODERATOR"
        : (m.restricted || m.role === "RESTRICTED");
      const qOk = !q || (m.displayName || "").toLowerCase().includes(q.toLowerCase());
      return fOk && qOk;
    });
    const listEl = $("g-mem-list");
    listEl.innerHTML = filtered.map((m) => {
      const isMe = m.userId === currentUser.uid || m.id === currentUser.uid;
      const canAct = !isMe && m.role !== "OWNER" && (isAdmin || (isMod && m.role === "MEMBER"));
      const isRest = m.restricted || m.role === "RESTRICTED";
      return `
        <div class="chat-row" style="cursor:default;align-items:flex-start;padding:8px">
          <div class="avatar" style="width:36px;height:36px;font-size:13px">${esc((m.displayName || "M").slice(0, 1).toUpperCase())}</div>
          <div class="row-meta" style="flex:1">
            <div class="row-name" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
              ${esc(m.displayName || m.id)}${isMe ? " (You)" : ""} ${roleBadge(m.role, m.restricted)}
            </div>
            ${canAct ? `
              <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:5px">
                <button class="btn btn-ghost" data-act="restrict" data-uid="${esc(m.id)}" data-cur="${isRest ? 1 : 0}" style="padding:3px 7px;font-size:10.5px">${isRest ? "Unsuspend" : "Suspend"}</button>
                ${isAdmin ? `
                  <button class="btn btn-ghost" data-act="admin" data-uid="${esc(m.id)}" data-cur="${m.role === "ADMIN" ? 1 : 0}" style="padding:3px 7px;font-size:10.5px">${m.role === "ADMIN" ? "Demote Admin" : "Make Admin"}</button>
                  <button class="btn btn-ghost" data-act="mod" data-uid="${esc(m.id)}" data-cur="${m.role === "MODERATOR" ? 1 : 0}" style="padding:3px 7px;font-size:10.5px">${m.role === "MODERATOR" ? "Remove Mod" : "Make Mod"}</button>
                  <button class="btn btn-ghost" data-act="remove" data-uid="${esc(m.id)}" style="padding:3px 7px;font-size:10.5px;color:#dc2626">Remove</button>
                ` : ""}
              </div>
            ` : ""}
          </div>
        </div>
      `;
    }).join("") || `<div style="padding:12px;color:var(--muted);font-size:12px">No matching members.</div>`;

    listEl.querySelectorAll("[data-act]").forEach((btn) => {
      btn.onclick = async () => {
        const tUid = btn.dataset.uid;
        try {
          if (btn.dataset.act === "restrict") {
            const next = btn.dataset.cur !== "1";
            await updateDoc(doc(db, "groups", gid, "members", tUid), { restricted: next, role: next ? "RESTRICTED" : "MEMBER" });
          } else if (btn.dataset.act === "admin") {
            await updateDoc(doc(db, "groups", gid, "members", tUid), { role: btn.dataset.cur === "1" ? "MEMBER" : "ADMIN", restricted: false });
          } else if (btn.dataset.act === "mod") {
            await updateDoc(doc(db, "groups", gid, "members", tUid), { role: btn.dataset.cur === "1" ? "MEMBER" : "MODERATOR", restricted: false });
          } else if (btn.dataset.act === "remove") {
            const rb = writeBatch(db);
            rb.update(doc(db, "groups", gid), { memberIds: arrayRemove(tUid), memberCount: increment(-1), lastMemberOpUid: tUid, updatedAt: serverTimestamp() });
            rb.delete(doc(db, "groups", gid, "members", tUid));
            await rb.commit();
          }
          renderGroupInfoModal();
        } catch (err) { toast(humanPermError("Group action", err), "error"); }
      };
    });
  };

  let curFilter = "ALL";
  paintMembers(curFilter, "");
  $("modal-body").querySelectorAll(".g-chip").forEach((ch) => {
    ch.onclick = () => { curFilter = ch.dataset.f; paintMembers(curFilter, $("g-mem-search").value); };
  });
  $("g-mem-search").oninput = (e) => paintMembers(curFilter, e.target.value);

  if ($("g-copy-invite")) {
    $("g-copy-invite").onclick = async () => {
      try {
        const bytes = new Uint8Array(8);
        crypto.getRandomValues(bytes);
        const token = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
        await setDoc(doc(db, "groups", gid, "invitations", token), { token, active: true, maxUses: 0, useCount: 0, createdBy: currentUser.uid, createdAtMs: Date.now() });
        const link = `https://codebihin.in/join/${gid}?token=${token}`;
        navigator.clipboard?.writeText(link);
        toast("Invite link copied!", "success");
      } catch (err) { toast(humanPermError("Invite Link", err), "error"); }
    };
  }
  if ($("g-add-member")) {
    $("g-add-member").onclick = async () => {
      try {
        const dir = await loadDirectory();
        const existing = new Set(members.map((m) => m.id));
        const cands = dir.filter((u) => !existing.has(u.uid));
        $("modal-body").innerHTML = `
          <div style="font-weight:700;margin-bottom:8px">Add Approved User</div>
          ${cands.map((u) => `<div class="chat-row add-u" data-uid="${esc(u.uid)}" data-name="${esc(u.displayName || "User")}"><div class="avatar">${esc((u.displayName || "U").slice(0, 1).toUpperCase())}</div><div class="row-meta"><div class="row-name">${esc(u.displayName || u.uid)}</div></div><span>+</span></div>`).join("") || `<p style="color:var(--muted)">No new approved users available.</p>`}
          <button id="g-back-info" class="btn btn-ghost" style="width:100%;margin-top:10px">← Back</button>
        `;
        $("g-back-info").onclick = renderGroupInfoModal;
        $("modal-body").querySelectorAll(".add-u").forEach((r) => {
          r.onclick = async () => {
            try {
              const targetUid = r.dataset.uid;
              const batch = writeBatch(db);
              batch.set(doc(db, "groups", gid, "members", targetUid), {
                userId: targetUid, displayName: r.dataset.name, photoUrl: "", role: "MEMBER", status: "ACTIVE", muted: false, restricted: false, joinedAtMs: Date.now(),
              });
              batch.update(doc(db, "groups", gid), { memberIds: arrayUnion(targetUid), memberCount: increment(1), lastMemberOpUid: targetUid, updatedAt: serverTimestamp() });
              await batch.commit();
              toast("Member added!", "success");
              renderGroupInfoModal();
            } catch (err) { toast(humanPermError("Add Member", err), "error"); }
          };
        });
      } catch (err) { toast(humanPermError("Directory", err), "error"); }
    };
  }
  $("g-exit").onclick = async () => {
    if (!confirm("Exit this group?")) return;
    try {
      const eb = writeBatch(db);
      eb.update(doc(db, "groups", gid), { memberIds: arrayRemove(currentUser.uid), memberCount: increment(-1), updatedAt: serverTimestamp() });
      eb.delete(doc(db, "groups", gid, "members", currentUser.uid));
      await eb.commit();
      $("modal-bg").classList.add("hidden");
      activeChat = null;
      $("messages").innerHTML = `<div class="empty-chat"><p>You exited the group.</p></div>`;
      toast("Exited group.", "success");
    } catch (err) { toast(humanPermError("Exit Group", err), "error"); }
  };
  $("g-report").onclick = async () => {
    const reason = prompt("Reason for reporting this group:") || "Reported by member";
    await addDoc(collection(db, "groups", gid, "auditLogs"), { actorUid: currentUser.uid, action: "GROUP_REPORTED", targetUid: gid, note: reason.slice(0, 300), createdAtMs: Date.now() }).catch(() => {});
    toast("Group report logged.", "success");
  };
  if ($("g-delete")) {
    $("g-delete").onclick = async () => {
      if (!confirm("Permanently delete this group for ALL members?")) return;
      try {
        await updateDoc(doc(db, "groups", gid), { deleted: true, updatedAt: serverTimestamp() });
        $("modal-bg").classList.add("hidden");
        activeChat = null;
        $("messages").innerHTML = `<div class="empty-chat"><p>Group deleted permanently.</p></div>`;
        toast("Group deleted.", "success");
      } catch (err) { toast(humanPermError("Delete Group", err), "error"); }
    };
  }
}

$("btn-group-info").onclick = renderGroupInfoModal;

async function loadDirectory() {
  try {
    const snap = await getDocs(query(collection(db, "publicProfiles"), where("accountStatus", "==", "APPROVED")));
    return snap.docs.map((d) => ({ uid: d.id, ...d.data() })).filter((u) => u.uid !== currentUser.uid);
  } catch (err) {
    if (isVerifiedOwner) {
      const uSnap = await getDocs(query(collection(db, "users"), where("accountStatus", "==", "APPROVED")));
      return uSnap.docs.map((d) => ({ uid: d.id, ...d.data() })).filter((u) => u.uid !== currentUser.uid);
    }
    throw err;
  }
}

async function openNewChatModal() {
  closeMobileDrawer();
  $("modal-title").textContent = "Start New Chat";
  $("modal-body").innerHTML = "Loading users…";
  $("modal-bg").classList.remove("hidden");
  let users = [];
  try {
    users = await loadDirectory();
  } catch (err) {
    $("modal-body").innerHTML = `<div class="err">${esc(humanPermError("Load Users", err))}</div>`;
    return;
  }
  $("modal-body").innerHTML = users.length
    ? users.map((u) => `<div class="chat-row" data-uid="${esc(u.uid)}" data-name="${esc(u.displayName || "User")}"><div class="avatar">${esc((u.displayName || "U").slice(0, 1).toUpperCase())}</div><div class="row-meta"><div class="row-name">${esc(u.displayName || "CodeBihin User")}</div></div></div>`).join("")
    : `<p style="color:var(--muted)">No other approved users found.</p>`;
  $("modal-body").querySelectorAll(".chat-row").forEach((row) => {
    row.onclick = async () => {
      try {
        const peerUid = row.dataset.uid, peerName = row.dataset.name;
        const convId = pairId(currentUser.uid, peerUid);
        await ensureDmConversationDoc(convId, peerUid, peerName);
        $("modal-bg").classList.add("hidden");
        setTab("chats");
        openChat({ kind: "dm", id: convId, title: peerName, peerUid, sub: "Direct conversation" });
      } catch (err) {
        recordPermError("newChat", "Start Chat", err);
        toast(humanPermError("Start Chat", err), "error");
      }
    };
  });
}

async function openNewGroupModal() {
  closeMobileDrawer();
  $("modal-title").textContent = "Create Group";
  $("modal-body").innerHTML = "Loading members…";
  $("modal-bg").classList.remove("hidden");
  let users = [];
  try {
    users = await loadDirectory();
  } catch (err) {
    $("modal-body").innerHTML = `<div class="err">${esc(humanPermError("Load Users", err))}</div>`;
    return;
  }
  $("modal-body").innerHTML = `
    <div class="field"><label>Group Name *</label><input id="g-name" class="input" placeholder="e.g. CodeBihin Team" /></div>
    <div class="field"><label>Description</label><input id="g-desc" class="input" placeholder="Optional description" /></div>
    <div class="field"><label>Select Members</label>
      <div style="max-height:180px;overflow-y:auto;border:1px solid var(--border);border-radius:12px;padding:6px">
        ${users.map((u) => `<label style="display:flex;align-items:center;gap:8px;padding:6px"><input type="checkbox" class="g-pick" value="${esc(u.uid)}" data-name="${esc(u.displayName || "User")}" /> ${esc(u.displayName || "User")}</label>`).join("")}
      </div>
    </div>
    <button id="g-submit" class="btn btn-primary" style="width:100%">Create Group</button>
  `;
  $("g-submit").onclick = async () => {
    const name = $("g-name").value.trim();
    if (!name) return toast("Enter a group name.", "error");
    try {
      const picked = [...document.querySelectorAll(".g-pick:checked")].map((el) => ({ uid: el.value, name: el.dataset.name }));
      const gRef = doc(collection(db, "groups"));
      const now = Date.now();
      const createBatch = writeBatch(db);
      createBatch.set(gRef, {
        groupId: gRef.id, name: name.slice(0, 100), description: $("g-desc").value.trim().slice(0, 1000), photoUrl: "", ownerId: currentUser.uid,
        privacy: "PRIVATE", memberIds: [currentUser.uid], memberCount: 1, messagePermission: "EVERYONE",
        infoPermission: "ADMINS_ONLY", inviteLinkEnabled: true, requireJoinApproval: false,
        lastMessagePreview: "Group created", lastSenderName: String(myProfile?.displayName || "Owner").slice(0, 100), lastMessageAtMs: now, createdAtMs: now, updatedAt: serverTimestamp(),
      });
      createBatch.set(doc(db, "groups", gRef.id, "members", currentUser.uid), { userId: currentUser.uid, displayName: String(myProfile?.displayName || "Owner").slice(0, 100), photoUrl: "", role: "OWNER", status: "ACTIVE", muted: false, restricted: false, joinedAtMs: now });
      await createBatch.commit();
      let addedCount = 1;
      for (const p of picked) {
        if (!p.uid || p.uid === currentUser.uid) continue;
        try {
          const mb = writeBatch(db);
          mb.set(doc(db, "groups", gRef.id, "members", p.uid), { userId: p.uid, displayName: String(p.name || "User").slice(0, 100), photoUrl: "", role: "MEMBER", status: "ACTIVE", muted: false, restricted: false, joinedAtMs: Date.now() });
          mb.update(gRef, { memberIds: arrayUnion(p.uid), memberCount: increment(1), lastMemberOpUid: p.uid, updatedAt: serverTimestamp() });
          await mb.commit();
          addedCount++;
        } catch (err) { console.warn("Skipping member add:", p.uid, err.message); }
      }
      $("modal-bg").classList.add("hidden");
      setTab("groups");
      openChat({ kind: "group", id: gRef.id, title: name, sub: `${addedCount} members` });
      toast("Group created!", "success");
    } catch (err) {
      recordPermError("newGroup", "Create Group", err);
      toast(humanPermError("Create Group", err), "error");
    }
  };
}

$("btn-new-chat").onclick = openNewChatModal;
$("btn-new-group").onclick = openNewGroupModal;
$("pane-cta").onclick = () => {
  if (activeTab === "status") openPostStatusModal();
  else if (activeTab === "groups") openNewGroupModal();
  else if (activeTab === "walkie") pollWebWalkie();
  else openNewChatModal();
};

// 9. Embedded Live Web Walkie-Talkie (Push-to-Talk via Supabase)
const WK_HEADERS = {
  apikey: SUPABASE_PUBLISHABLE_KEY,
  Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}`,
};
let wkStatuses = [];
let wkClips = [];
let wkPollTimer = null;
let wkSeenIds = new Set();
let wkUnreadIds = new Set();
let wkPrimed = false;
let wkAudioUnlocked = false;
let wkAudioCtx = null;
let wkQueue = [];
let wkIsPlaying = false;
let wkCurrentAudio = null;
let wkCurrentClip = null;
let wkRecorder = null;
let wkChunks = [];
let wkRecording = false;
let wkRecStartMs = 0;
let wkLastClipKey = "";
let wkDirLoaded = false;

function wkChime(kind = "clip") {
  try {
    if (!wkAudioUnlocked) return;
    if (!wkAudioCtx) wkAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (wkAudioCtx.state === "suspended") wkAudioCtx.resume().catch(() => {});
    const now = wkAudioCtx.currentTime;
    (kind === "live" ? [880, 1175] : [660, 880]).forEach((f, idx) => {
      const osc = wkAudioCtx.createOscillator();
      const gain = wkAudioCtx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(f, now + idx * 0.08);
      gain.gain.setValueAtTime(0.07, now + idx * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.13);
      osc.connect(gain);
      gain.connect(wkAudioCtx.destination);
      osc.start(now + idx * 0.08);
      osc.stop(now + idx * 0.08 + 0.14);
    });
  } catch {}
}

function getWkTarget() {
  const mode = $("wchat-target-type")?.value || "OWNER";
  if (mode === "OWNER") return { targetType: "OWNER", targetUid: "OWNER", targetName: "Owner Control Room", roomId: "control_room" };
  if (mode === "ROOM") return { targetType: "ALL", targetUid: "ALL", targetName: "All Users", roomId: "control_room" };
  const sel = $("wchat-target-user");
  const uid = sel?.value || "ALL";
  const name = sel?.options?.[sel.selectedIndex]?.text || "User";
  return { targetType: "USER", targetUid: uid, targetName: name, roomId: "direct" };
}

function selectWalkieTarget(uid, name = "") {
  if (!uid) return;
  const typeSel = $("wchat-target-type");
  const userSel = $("wchat-target-user");
  if (!typeSel || !userSel) return;
  typeSel.value = "USER";
  userSel.classList.remove("hidden");
  if (!Array.from(userSel.options).some((o) => o.value === uid)) {
    const opt = document.createElement("option");
    opt.value = uid;
    opt.textContent = name || uid;
    opt.style.color = "#0f172a";
    userSel.appendChild(opt);
  }
  userSel.value = uid;
  const lbl = userSel.options[userSel.selectedIndex]?.text || name || uid;
  if ($("wchat-ptt-status")) $("wchat-ptt-status").textContent = `Target locked → ${lbl}`;
  toast(`Walkie target: ${lbl}`, "success");
}

async function populateWalkieTargets() {
  if (wkDirLoaded || !currentUser) return;
  try {
    const users = await loadDirectory();
    const sel = $("wchat-target-user");
    if (!sel) return;
    sel.innerHTML = users
      .filter((u) => u.uid !== currentUser.uid)
      .map((u) => `<option value="${esc(u.uid)}" style="color:#0f172a">${esc(u.displayName || u.email || u.uid)}</option>`)
      .join("") || `<option value="ALL" style="color:#0f172a">No other users yet</option>`;
    wkDirLoaded = true;
  } catch {}
}

async function upsertWebWalkieStatus({ isSpeaking, pingTargetUid = null, pingAtMs = null }) {
  if (!currentUser) return;
  const tgt = getWkTarget();
  const payload = {
    user_id: currentUser.uid,
    display_name: myProfile?.displayName || currentUser.displayName || currentUser.email || currentUser.uid,
    role: isVerifiedOwner ? "OWNER" : "USER",
    room_id: tgt.roomId,
    target_type: tgt.targetType,
    target_uid: tgt.targetUid,
    is_speaking: Boolean(isSpeaking),
    updated_at_ms: Date.now(),
  };
  if (pingTargetUid != null) payload.ping_target_uid = pingTargetUid;
  if (pingAtMs != null) payload.ping_at_ms = pingAtMs;
  await fetch(`${SUPABASE_URL}/rest/v1/walkie_status?on_conflict=user_id`, {
    method: "POST",
    headers: { ...WK_HEADERS, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(payload),
  }).catch(() => {});
}

function drainWkQueue() {
  if (wkIsPlaying || !wkQueue.length) return;
  const next = wkQueue.shift();
  wkCurrentClip = next;
  wkUnreadIds.delete(next.id);
  wkIsPlaying = true;
  renderWebWalkieClips(true);
  const a = new Audio(next.audio_url);
  wkCurrentAudio = a;
  const done = () => {
    if (wkCurrentAudio !== a) return;
    wkCurrentAudio = null;
    wkCurrentClip = null;
    wkIsPlaying = false;
    renderWebWalkieClips(true);
    drainWkQueue();
  };
  a.onended = done;
  a.onerror = done;
  a.play().catch(() => {
    toast("Tap 'Enable Auto-Play & Chime' to allow radio playback.", "error");
    done();
  });
}

function enqueueWkClip(clip, forceNow = false) {
  if (!clip?.audio_url) return;
  if (forceNow) {
    wkQueue = wkQueue.filter((c) => c.id !== clip.id);
    wkQueue.unshift(clip);
    if (wkCurrentAudio) {
      try { wkCurrentAudio.pause(); wkCurrentAudio.src = ""; } catch {}
      wkCurrentAudio = null;
      wkIsPlaying = false;
      wkCurrentClip = null;
    }
  } else if (wkCurrentClip?.id === clip.id || wkQueue.some((c) => c.id === clip.id)) {
    return;
  } else {
    wkQueue.push(clip);
  }
  drainWkQueue();
}

function renderWebWalkieClips(force = false) {
  const el = $("wchat-clips-list");
  if (!el) return;
  const anyInline = Array.from(el.querySelectorAll("audio")).some((a) => !a.paused && !a.ended);
  const filtered = wkClips.filter((c) => {
    if (isVerifiedOwner) return true;
    return c.sender_uid === currentUser?.uid || c.target_uid === currentUser?.uid || (c.target_type === "ALL" && c.target_uid === "ALL");
  });
  const key = `${wkCurrentClip?.id || ""}|${filtered.map((c) => c.id).join(",")}|${[...wkUnreadIds].join(",")}`;
  if (!force && (anyInline || key === wkLastClipKey)) return;
  wkLastClipKey = key;

  if (!filtered.length) {
    el.innerHTML = `<div style="padding:18px;text-align:center;color:var(--muted);font-size:13px">No voice transmissions yet. Tap the microphone button above to speak!</div>`;
    return;
  }
  el.innerHTML = filtered.slice(0, 30).map((c) => {
    const isPlaying = wkCurrentClip?.id === c.id;
    const isUnread = wkUnreadIds.has(c.id);
    const dur = Math.max(1, Math.round((Number(c.duration_ms) || 1000) / 1000));
    const ts = c.created_at_ms ? new Date(Number(c.created_at_ms)).toLocaleString([], { dateStyle: "short", timeStyle: "short" }) : "";
    const roleBadge = c.sender_role === "OWNER"
      ? `<span style="background:#0b4447;color:#fff;font-size:9.5px;padding:2px 6px;border-radius:99px;font-weight:800">OWNER</span>`
      : `<span style="background:var(--cyan-soft);color:var(--teal-dark);font-size:9.5px;padding:2px 6px;border-radius:99px;font-weight:800">USER</span>`;
    return `
      <div class="wk-clip-card ${isPlaying ? "playing" : isUnread ? "unread" : ""}">
        <div style="flex:1;min-width:180px">
          <div style="font-weight:700;font-size:13px;display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            ${isPlaying ? "▶" : isUnread ? `<span style="color:#ef4444">●</span>` : ""}
            ${roleBadge} ${esc(c.sender_name || c.sender_uid)} <span style="color:var(--muted)">→</span> ${esc(c.target_name || c.target_uid)}
          </div>
          <div style="font-size:11px;color:var(--muted);margin-top:2px">${dur}s • ${esc(ts)}</div>
        </div>
        <audio controls preload="none" src="${esc(c.audio_url)}" style="height:32px;max-width:210px"></audio>
        <div style="display:flex;gap:6px">
          <button type="button" class="btn btn-ghost" data-wk-play="${esc(c.id)}" style="padding:5px 9px;font-size:11.5px">▶ Queue</button>
          ${c.sender_uid !== currentUser?.uid ? `<button type="button" class="btn btn-primary" data-wk-reply="${esc(c.sender_uid)}" data-wk-rname="${esc(c.sender_name || c.sender_uid)}" style="padding:5px 9px;font-size:11.5px">↩ Reply</button>` : ""}
        </div>
      </div>
    `;
  }).join("");
  el.querySelectorAll("[data-wk-play]").forEach((b) => {
    b.onclick = () => {
      const clip = wkClips.find((x) => x.id === b.dataset.wkPlay);
      if (clip) enqueueWkClip(clip, true);
    };
  });
  el.querySelectorAll("[data-wk-reply]").forEach((b) => {
    b.onclick = () => selectWalkieTarget(b.dataset.wkReply, b.dataset.wkRname);
  });
}

async function pollWebWalkie() {
  if (!currentUser) return;
  const syncEl = $("wchat-sync-label");
  const disabledNote = $("wchat-disabled-note");
  const pttBtn = $("wchat-ptt-btn");
  const off = settings.walkieEnabled === false && !isVerifiedOwner;
  if (disabledNote) disabledNote.classList.toggle("hidden", !off);
  if (pttBtn) pttBtn.disabled = off;

  try {
    const [stRes, clRes] = await Promise.all([
      fetch(`${SUPABASE_URL}/rest/v1/walkie_status?order=updated_at_ms.desc&limit=40`, { headers: WK_HEADERS }),
      fetch(`${SUPABASE_URL}/rest/v1/walkie_clips?order=created_at_ms.desc&limit=40`, { headers: WK_HEADERS }),
    ]);
    if (!stRes.ok || !clRes.ok) throw new Error(`HTTP ${stRes.status}/${clRes.status}`);
    const [sts, cls] = await Promise.all([stRes.json(), clRes.json()]);
    wkStatuses = Array.isArray(sts) ? sts : [];
    const now = Date.now();
    const liveSpeakers = wkStatuses.filter((s) => s.is_speaking && (now - Number(s.updated_at_ms || 0)) < 16000 && s.user_id !== currentUser.uid);

    const railDot = $("walkie-dot");
    const livePill = $("wchat-live-pill");
    const spBanner = $("wchat-speaker-banner");
    if (railDot) {
      railDot.classList.toggle("hidden", !liveSpeakers.length);
      railDot.classList.toggle("speaking", liveSpeakers.length > 0);
    }
    if (livePill && spBanner) {
      if (liveSpeakers.length) {
        const sp = liveSpeakers[0];
        livePill.classList.add("on-air");
        livePill.textContent = `● LIVE ON AIR`;
        spBanner.textContent = `${sp.display_name || sp.user_id} is speaking right now → ${sp.target_uid || "ALL"}`;
      } else {
        livePill.classList.remove("on-air");
        livePill.textContent = "STANDBY";
        spBanner.textContent = "Live HTTPS Push-to-Talk synced with Android & Owner Control Room.";
      }
    }

    if (Array.isArray(cls)) {
      if (!wkPrimed) {
        wkSeenIds = new Set(cls.map((c) => c.id));
        wkPrimed = true;
      } else {
        const fresh = cls
          .filter((c) => !wkSeenIds.has(c.id) && c.sender_uid !== currentUser.uid)
          .filter((c) => isVerifiedOwner || c.target_uid === currentUser.uid || (c.target_type === "ALL" && c.target_uid === "ALL"))
          .sort((a, b) => Number(a.created_at_ms || 0) - Number(b.created_at_ms || 0));
        if (fresh.length) {
          fresh.forEach((c) => {
            wkUnreadIds.add(c.id);
            wkSeenIds.add(c.id);
            if (wkAudioUnlocked) enqueueWkClip(c, false);
          });
          wkChime("clip");
          const newest = fresh[fresh.length - 1];
          toast(`📻 ${fresh.length} new Walkie clip(s) from ${newest.sender_name || "User"}`, "success");
          showDesktopNotif("CodeBihin Walkie-Talkie", `Voice clip from ${newest.sender_name || "User"}`);
        }
        cls.forEach((c) => wkSeenIds.add(c.id));
      }
      wkClips = cls;
      if (activeTab === "walkie") {
        renderList();
        renderWebWalkieClips();
      }
    }
    if (syncEl) syncEl.textContent = `Live • ${new Date().toLocaleTimeString()}`;
  } catch (err) {
    if (syncEl) syncEl.textContent = `Reconnecting… (${err.message})`;
  }
}

function startWebWalkiePolling() {
  if (wkPollTimer) return;
  pollWebWalkie();
  wkPollTimer = setInterval(pollWebWalkie, 5000);
}

if ($("wchat-target-type")) {
  $("wchat-target-type").onchange = (e) => {
    $("wchat-target-user")?.classList.toggle("hidden", e.target.value !== "USER");
    if (e.target.value === "USER") populateWalkieTargets();
  };
}
if ($("wchat-enable-audio-btn")) {
  $("wchat-enable-audio-btn").onclick = () => {
    wkAudioUnlocked = true;
    wkChime("live");
    $("wchat-enable-audio-btn").textContent = "✓ Auto-Play Ready";
    toast("Walkie-Talkie audio & chimes enabled!", "success");
  };
}
if ($("wchat-ping-btn")) {
  $("wchat-ping-btn").onclick = async () => {
    const tgt = getWkTarget();
    await upsertWebWalkieStatus({ isSpeaking: false, pingTargetUid: tgt.targetUid, pingAtMs: Date.now() });
    toast(`Ping alert sent to ${tgt.targetName}!`, "success");
  };
}
if ($("wchat-ptt-btn")) {
  $("wchat-ptt-btn").onclick = async () => {
    const btn = $("wchat-ptt-btn");
    const lbl = $("wchat-ptt-label");
    const stEl = $("wchat-ptt-status");
    if (settings.walkieEnabled === false && !isVerifiedOwner) {
      toast("Walkie-Talkie is currently disabled by Owner.", "error");
      return;
    }
    const acct = String(myProfile?.accountStatus || "APPROVED").toUpperCase();
    if (!isVerifiedOwner && acct !== "APPROVED") {
      toast(`Your account is ${acct}. Walkie-Talkie unavailable.`, "error");
      return;
    }
    if (!wkRecording) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
          ? "audio/webm;codecs=opus"
          : (MediaRecorder.isTypeSupported("audio/mp4") ? "audio/mp4" : "");
        wkChunks = [];
        wkRecorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
        wkRecorder.ondataavailable = (ev) => { if (ev.data.size > 0) wkChunks.push(ev.data); };
        wkRecorder.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          const durationMs = Math.max(300, Date.now() - wkRecStartMs);
          await upsertWebWalkieStatus({ isSpeaking: false });
          if (!wkChunks.length) { stEl.textContent = "Recording too short."; return; }
          const ext = (wkRecorder.mimeType || "").includes("mp4") ? "m4a" : "webm";
          const file = new File(
            [new Blob(wkChunks, { type: wkRecorder.mimeType || "audio/webm" })],
            `web_ptt_${Date.now()}.${ext}`,
            { type: wkRecorder.mimeType || "audio/webm" }
          );
          const tgt = getWkTarget();
          stEl.textContent = "Uploading transmission…";
          try {
            const up = await uploadToSupabase("chat-media", `walkie/${tgt.roomId}`, file);
            const ins = await fetch(`${SUPABASE_URL}/rest/v1/walkie_clips`, {
              method: "POST",
              headers: { ...WK_HEADERS, "Content-Type": "application/json", Prefer: "return=minimal" },
              body: JSON.stringify({
                room_id: tgt.roomId,
                sender_uid: currentUser.uid,
                sender_name: myProfile?.displayName || currentUser.displayName || currentUser.email || currentUser.uid,
                sender_role: isVerifiedOwner ? "OWNER" : "USER",
                target_type: tgt.targetType,
                target_uid: tgt.targetUid,
                target_name: tgt.targetName,
                audio_url: up.publicUrl,
                duration_ms: durationMs,
                created_at_ms: Date.now(),
              }),
            });
            if (!ins.ok) throw new Error(`HTTP ${ins.status}`);
            stEl.textContent = `✓ Sent to ${tgt.targetName}!`;
            pollWebWalkie();
          } catch (err) {
            stEl.textContent = `Send failed: ${err.message}`;
            toast(`Walkie send failed: ${err.message}`, "error");
          }
        };
        wkRecStartMs = Date.now();
        wkRecording = true;
        wkRecorder.start();
        btn.classList.add("recording");
        lbl.textContent = "TAP TO SEND";
        stEl.textContent = "🔴 LIVE — Speaking now…";
        upsertWebWalkieStatus({ isSpeaking: true });
      } catch (err) {
        toast(`Microphone permission needed: ${err.message}`, "error");
      }
    } else {
      wkRecording = false;
      btn.classList.remove("recording");
      lbl.textContent = "TAP TO SPEAK";
      stEl.textContent = "Finalizing…";
      try { wkRecorder?.stop(); } catch {}
    }
  };
}

if ($("wchat-sos-btn")) {
  $("wchat-sos-btn").onclick = async () => {
    if (!currentUser) return;
    if (!confirm("Send an urgent EMERGENCY SOS alert to ALL CodeBihin users and the Control Room?")) return;
    const btn = $("wchat-sos-btn");
    btn.disabled = true;
    let lat = null, lon = null;
    if (navigator.geolocation) {
      await new Promise((resolve) => {
        navigator.geolocation.getCurrentPosition(
          (p) => { lat = p.coords.latitude; lon = p.coords.longitude; resolve(); },
          () => resolve(),
          { timeout: 3000 }
        );
      });
    }
    try {
      await triggerEmergencyAlertInSupabase({
        senderUid: currentUser.uid,
        senderName: myProfile?.displayName || currentUser.displayName || currentUser.email || currentUser.uid,
        latitude: lat,
        longitude: lon,
      });
      toast("🚨 EMERGENCY SOS alert sent to ALL users & Control Room!", "success");
    } catch (err) {
      toast(`SOS failed: ${err.message}`, "error");
    } finally {
      btn.disabled = false;
    }
  };
}


