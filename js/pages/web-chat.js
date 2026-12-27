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
  collection,
  query,
  where,
  orderBy,
  limitToLast,
  onSnapshot,
  getDocs,
  serverTimestamp,
  increment,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { FIREBASE_CONFIG } from "../firebase-config.js";
import { uploadToSupabase, upsertLiveLocation } from "../supabase-config.js";

const app = initializeApp(FIREBASE_CONFIG);
const auth = getAuth(app);
const db = getFirestore(app);

let currentUser = null;
let myProfile = null;
let settings = { maintenanceMode: false, callingEnabled: true, liveLocationEnabled: true, mediaSharingEnabled: true, appNotice: "" };
let activeTab = "chats"; // "chats" | "groups"
let conversations = [];
let groups = [];
let activeChat = null; // { kind: "dm"|"group", id, title, peerUid, photoUrl }
let unsubMessages = null;
let unsubConvs = null;
let unsubGroups = null;
let seenMsgIds = new Set();

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pairId = (a, b) => [a, b].sort().join("_");
const fmtTime = (ms) => {
  if (!ms) return "";
  return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
};

function showDesktopNotif(title, body) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  if (document.visibilityState === "visible") return;
  try {
    new Notification(title, { body, icon: "assets/logo.svg" });
  } catch {}
}

// 1. Live Pre-login Maintenance Gate & Remote Notice
onSnapshot(doc(db, "systemSettings", "global"), (snap) => {
  if (snap.exists()) settings = { ...settings, ...snap.data() };
  if (settings.maintenanceMode) {
    $("maintenance-msg").textContent = settings.maintenanceMessage || "CodeBihin is undergoing scheduled maintenance.";
    $("maintenance-view").classList.remove("hidden");
    $("login-view").classList.add("hidden");
    $("app-view").classList.add("hidden");
    return;
  }
  $("maintenance-view").classList.add("hidden");
  if (currentUser) $("app-view").classList.remove("hidden");
  else $("login-view").classList.remove("hidden");

  if (settings.appNotice) {
    $("app-notice").textContent = settings.appNotice;
    $("app-notice").classList.remove("hidden");
  } else {
    $("app-notice").classList.add("hidden");
  }
});

// 2. Login Form
$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("login-err").classList.add("hidden");
  try {
    await signInWithEmailAndPassword(auth, $("login-email").value.trim(), $("login-password").value);
  } catch (err) {
    $("login-err").textContent = err.message || "Sign-in failed.";
    $("login-err").classList.remove("hidden");
  }
});

$("btn-signout").onclick = () => signOut(auth);
$("btn-notif-perm").onclick = async () => {
  if (!("Notification" in window)) return alert("Browser notifications not supported.");
  const perm = await Notification.requestPermission();
  alert(`Notifications: ${perm}`);
};

// 3. Auth State
onAuthStateChanged(auth, async (user) => {
  currentUser = user;
  if (!user) {
    if (unsubConvs) unsubConvs();
    if (unsubGroups) unsubGroups();
    if (unsubMessages) unsubMessages();
    $("app-view").classList.add("hidden");
    if (!settings.maintenanceMode) $("login-view").classList.remove("hidden");
    return;
  }
  const uSnap = await getDoc(doc(db, "users", user.uid));
  myProfile = uSnap.exists() ? uSnap.data() : { displayName: user.displayName || user.email };
  if (myProfile.accountStatus && myProfile.accountStatus !== "APPROVED") {
    $("login-err").textContent = `Account status is ${myProfile.accountStatus}. Only APPROVED accounts can chat.`;
    $("login-err").classList.remove("hidden");
    await signOut(auth);
    return;
  }
  $("login-view").classList.add("hidden");
  if (!settings.maintenanceMode) $("app-view").classList.remove("hidden");
  startListeners();
});

function startListeners() {
  if (unsubConvs) unsubConvs();
  if (unsubGroups) unsubGroups();

  unsubConvs = onSnapshot(
    query(collection(db, "conversations"), where("participants", "array-contains", currentUser.uid)),
    (snap) => {
      conversations = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter((c) => c.participantInfo?.[currentUser.uid]?.deleted !== true)
        .sort((a, b) => (b.lastMessageAtMs || 0) - (a.lastMessageAtMs || 0));
      renderList();
    },
    (err) => console.warn("conversations listener:", err.message)
  );

  unsubGroups = onSnapshot(
    query(collection(db, "groups"), where("memberIds", "array-contains", currentUser.uid)),
    (snap) => {
      groups = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (b.lastMessageAtMs || 0) - (a.lastMessageAtMs || 0));
      renderList();
    },
    (err) => console.warn("groups listener:", err.message)
  );
}

function renderList() {
  const q = $("list-search").value.trim().toLowerCase();
  const listEl = $("chat-list");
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
          <div class="bubble-time">${fmtTime(g.lastMessageAtMs)}</div>
        </div>
      `).join("")
      : `<div style="padding:28px 18px;text-align:center;color:#647b82;font-size:13px">No groups yet. Click <b>+ Group</b> to create one!</div>`;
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
        const info = c.participantInfo?.[peerUid] || {};
        const name = info.displayName || "CodeBihin User";
        const unread = c.participantInfo?.[currentUser.uid]?.unreadCount || 0;
        return `
          <div class="chat-row ${activeChat?.kind === "dm" && activeChat.id === c.id ? "active" : ""}" data-kind="dm" data-id="${esc(c.id)}" data-peer="${esc(peerUid)}" data-name="${esc(name)}">
            <div class="avatar">${esc(name.slice(0, 1).toUpperCase())}</div>
            <div class="row-meta">
              <div class="row-name">${esc(name)}</div>
              <div class="row-sub">${esc(c.lastMessageText || "Tap to start messaging")}</div>
            </div>
            <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px">
              <span class="bubble-time">${fmtTime(c.lastMessageAtMs)}</span>
              ${unread > 0 ? `<span class="row-badge">${unread}</span>` : ""}
            </div>
          </div>
        `;
      }).join("")
      : `<div style="padding:28px 18px;text-align:center;color:#647b82;font-size:13px">No chats yet. Click <b>+ New</b> to start chatting!</div>`;
  }

  listEl.querySelectorAll(".chat-row").forEach((row) => {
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

function openChat(target) {
  activeChat = target;
  seenMsgIds = new Set();
  $("app-view").classList.add("chat-open");
  $("btn-mobile-back").classList.remove("hidden");
  $("active-avatar").textContent = (target.title || "C").slice(0, 1).toUpperCase();
  $("active-title").textContent = target.title;
  $("active-sub").textContent = target.sub || "";
  $("composer").classList.remove("hidden");
  $("btn-clear-chat").classList.toggle("hidden", target.kind !== "dm");
  const showCall = target.kind === "dm" && settings.callingEnabled !== false;
  $("btn-call-audio").classList.toggle("hidden", !showCall);
  $("btn-call-video").classList.toggle("hidden", !showCall);

  renderList();
  if (unsubMessages) unsubMessages();
  const msgCol = target.kind === "group"
    ? collection(db, "groups", target.id, "messages")
    : collection(db, "conversations", target.id, "messages");

  unsubMessages = onSnapshot(query(msgCol, orderBy("createdAtMs", "asc"), limitToLast(150)), (snap) => {
    const msgs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const isInitial = seenMsgIds.size === 0;
    msgs.forEach((m) => {
      const sender = m.senderUid || m.senderId;
      if (!isInitial && !seenMsgIds.has(m.id) && sender !== currentUser.uid) {
        showDesktopNotif(target.title, m.text || "New message");
      }
      seenMsgIds.add(m.id);
    });
    renderMessages(msgs);
  });

  if (target.kind === "dm") {
    updateDoc(doc(db, "conversations", target.id), { [`participantInfo.${currentUser.uid}.unreadCount`]: 0 }).catch(() => {});
  }
}

function renderMessages(msgs) {
  const el = $("messages");
  if (!msgs.length) {
    el.innerHTML = `<div class="empty-chat"><p>No messages yet. Say hello! 👋</p></div>`;
    return;
  }
  el.innerHTML = msgs.map((m) => {
    const isMine = (m.senderUid || m.senderId) === currentUser.uid;
    const type = m.messageType || "TEXT";
    let body = esc(m.text || "");
    if (type === "IMAGE" && m.mediaUrl) {
      body = `<div>${esc(m.text || "Photo")}</div><a href="${esc(m.mediaUrl)}" target="_blank" rel="noopener"><img src="${esc(m.mediaUrl)}" alt="Photo" /></a>`;
    } else if (type === "FILE" && m.mediaUrl) {
      body = `📎 <a href="${esc(m.mediaUrl)}" target="_blank" rel="noopener">${esc(m.mediaName || m.text || "Download file")}</a>`;
    } else if (type === "LOCATION" && m.mediaUrl) {
      body = `📍 <a href="${esc(m.mediaUrl)}" target="_blank" rel="noopener">${esc(m.text || "Open Live Location")}</a>`;
    }
    const senderLabel = activeChat?.kind === "group" && !isMine ? `<div class="bubble-sender">${esc(m.senderName || "Member")}</div>` : "";
    return `
      <div class="bubble-wrap ${isMine ? "mine" : "theirs"}">
        <div class="bubble">${senderLabel}${body}</div>
        <div class="bubble-time">${fmtTime(m.createdAtMs)} ${isMine && m.status === "READ" ? "✓✓" : isMine ? "✓" : ""}</div>
      </div>
    `;
  }).join("");
  el.scrollTop = el.scrollHeight;
}

async function sendMessagePayload({ text, messageType = "TEXT", mediaUrl = "", mediaName = "", latitude = null, longitude = null }) {
  if (!activeChat || !currentUser) return;
  const now = Date.now();
  const clean = String(text || "").trim();
  if (!clean && !mediaUrl) return;
  const myName = myProfile?.displayName || currentUser.displayName || "User";

  if (activeChat.kind === "group") {
    const payload = {
      senderId: currentUser.uid,
      senderName: myName,
      messageType,
      text: clean,
      mediaUrl,
      replyToId: "",
      replyToText: "",
      reactions: {},
      pinned: false,
      edited: false,
      deletedForEveryone: false,
      status: "SENT",
      createdAtMs: now,
    };
    if (latitude != null && longitude != null) { payload.latitude = latitude; payload.longitude = longitude; }
    await addDoc(collection(db, "groups", activeChat.id, "messages"), payload);
    await updateDoc(doc(db, "groups", activeChat.id), {
      lastMessagePreview: clean.slice(0, 80),
      lastSenderName: myName,
      lastMessageAtMs: now,
      updatedAt: serverTimestamp(),
    });
  } else {
    const ref = doc(collection(db, "conversations", activeChat.id, "messages"));
    const payload = {
      messageId: ref.id,
      conversationId: activeChat.id,
      senderUid: currentUser.uid,
      recipientUid: activeChat.peerUid,
      text: clean,
      messageType,
      status: "DELIVERED",
      readBy: [currentUser.uid],
      createdAt: serverTimestamp(),
      createdAtMs: now,
    };
    if (mediaUrl) payload.mediaUrl = mediaUrl;
    if (mediaName) payload.mediaName = mediaName;
    if (latitude != null && longitude != null) { payload.latitude = latitude; payload.longitude = longitude; payload.isLiveLocation = true; }
    await setDoc(ref, payload);
    await updateDoc(doc(db, "conversations", activeChat.id), {
      hasMessages: true,
      lastMessageText: clean.slice(0, 120),
      lastSenderUid: currentUser.uid,
      lastMessageAt: serverTimestamp(),
      lastMessageAtMs: now,
      updatedAt: serverTimestamp(),
      [`participantInfo.${currentUser.uid}.unreadCount`]: 0,
      [`participantInfo.${currentUser.uid}.deleted`]: false,
      [`participantInfo.${activeChat.peerUid}.deleted`]: false,
      [`participantInfo.${activeChat.peerUid}.unreadCount`]: increment(1),
    });
  }
}

$("composer").addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = $("msg-input").value.trim();
  if (!text) return;
  $("msg-input").value = "";
  try { await sendMessagePayload({ text }); } catch (err) { alert(err.message); }
});

// Media & File uploads via Supabase + store fileName registry in Firestore mediaFiles
async function registerMediaInFirebase(up, bucket, mimeType) {
  try {
    await addDoc(collection(db, "mediaFiles"), {
      ownerUid: currentUser.uid,
      roomId: activeChat.id,
      fileName: up.name,
      supabaseBucket: bucket,
      objectPath: up.path,
      publicUrl: up.publicUrl,
      mimeType: mimeType || "application/octet-stream",
      sizeBytes: up.size || 0,
      createdAtMs: Date.now(),
    });
  } catch (e) { console.warn("mediaFiles registry skipped:", e.message); }
}

$("btn-attach-img").onclick = () => $("pick-image").click();
$("btn-attach-file").onclick = () => $("pick-file").click();
$("pick-image").onchange = async (e) => {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file || !activeChat) return;
  try {
    const up = await uploadToSupabase("chat-media", activeChat.id, file);
    await registerMediaInFirebase(up, "chat-media", file.type);
    await sendMessagePayload({ text: file.name || "Photo", messageType: "IMAGE", mediaUrl: up.publicUrl, mediaName: up.name });
  } catch (err) { alert(err.message); }
};
$("pick-file").onchange = async (e) => {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file || !activeChat) return;
  try {
    const up = await uploadToSupabase("chat-files", activeChat.id, file);
    await registerMediaInFirebase(up, "chat-files", file.type);
    await sendMessagePayload({ text: `File: ${up.name}`, messageType: "FILE", mediaUrl: up.publicUrl, mediaName: up.name });
  } catch (err) { alert(err.message); }
};

// Live Location Sharing via Supabase
$("btn-share-loc").onclick = () => {
  if (!activeChat || !navigator.geolocation) return alert("Geolocation unavailable.");
  navigator.geolocation.getCurrentPosition(async (pos) => {
    const { latitude, longitude } = pos.coords;
    const mapsUrl = `https://maps.google.com/?q=${latitude},${longitude}`;
    try {
      await upsertLiveLocation({
        roomId: activeChat.id,
        userId: currentUser.uid,
        displayName: myProfile?.displayName || "User",
        latitude,
        longitude,
      });
      await sendMessagePayload({
        text: `Live location shared (30 min): ${mapsUrl}`,
        messageType: "LOCATION",
        mediaUrl: mapsUrl,
        latitude,
        longitude,
      });
    } catch (err) { alert(err.message); }
  }, (err) => alert(err.message));
};

// Firebase Call-ID Based Web Calling (stores callId in Firestore `calls/{callId}`)
let unsubActiveCall = null;
function openCallModal(callId, peerName, isVideo, isIncoming) {
  $("modal-title").textContent = `${isVideo ? "Video" : "Voice"} Call • ID: ${callId.slice(0, 8)}`;
  $("modal-body").innerHTML = `
    <div style="text-align:center;padding:12px 0">
      <div style="font-size:40px">${isVideo ? "🎥" : "📞"}</div>
      <h3 style="margin:6px 0">${esc(peerName)}</h3>
      <div id="call-status-txt" style="color:#647b82;font-size:13px;margin-bottom:14px">${isIncoming ? "Incoming call…" : "Ringing…"}</div>
      <div style="font-size:11px;background:#f1f6f7;padding:6px 10px;border-radius:8px;margin-bottom:14px;word-break:break-all">Call ID: <code>${esc(callId)}</code></div>
      <div style="display:flex;gap:8px;justify-content:center">
        ${isIncoming ? `<button id="call-accept" class="btn btn-primary">Accept</button>` : ""}
        <button id="call-hangup" class="btn" style="background:#dc2626;color:#fff">${isIncoming ? "Decline" : "End Call"}</button>
      </div>
    </div>
  `;
  $("modal-bg").classList.remove("hidden");
  if (unsubActiveCall) unsubActiveCall();
  unsubActiveCall = onSnapshot(doc(db, "calls", callId), (snap) => {
    const st = snap.data()?.status || "ENDED";
    const stEl = $("call-status-txt");
    if (stEl) stEl.textContent = st === "CONNECTED" ? "Connected (Firebase Signaling Active)" : st;
    if (st === "ENDED" || st === "REJECTED") {
      if (unsubActiveCall) { unsubActiveCall(); unsubActiveCall = null; }
      $("modal-bg").classList.add("hidden");
    }
  });
  const acc = $("call-accept");
  if (acc) acc.onclick = () => updateDoc(doc(db, "calls", callId), { status: "CONNECTED", updatedAtMs: Date.now() });
  $("call-hangup").onclick = () => updateDoc(doc(db, "calls", callId), { status: isIncoming ? "REJECTED" : "ENDED", updatedAtMs: Date.now() });
}

async function triggerCall(isVideo) {
  if (!activeChat || activeChat.kind !== "dm") return;
  const ref = doc(collection(db, "calls"));
  await setDoc(ref, {
    callId: ref.id,
    callerUid: currentUser.uid,
    callerName: myProfile?.displayName || "User",
    calleeUid: activeChat.peerUid,
    calleeName: activeChat.title,
    isVideo,
    status: "RINGING",
    createdAtMs: Date.now(),
  });
  openCallModal(ref.id, activeChat.title, isVideo, false);
}
$("btn-call-audio").onclick = () => triggerCall(false);
$("btn-call-video").onclick = () => triggerCall(true);

// Listen for incoming Web calls addressed to me
onAuthStateChanged(auth, (u) => {
  if (!u) return;
  onSnapshot(query(collection(db, "calls"), where("calleeUid", "==", u.uid), where("status", "==", "RINGING")), (snap) => {
    const c = snap.docs[0];
    if (c && !unsubActiveCall) {
      const d = c.data();
      showDesktopNotif("Incoming CodeBihin Call", `${d.callerName || "User"} is calling…`);
      openCallModal(c.id, d.callerName || "User", !!d.isVideo, true);
    }
  }, () => {});
});

$("btn-clear-chat").onclick = async () => {
  if (!activeChat || activeChat.kind !== "dm") return;
  await updateDoc(doc(db, "conversations", activeChat.id), {
    [`participantInfo.${currentUser.uid}.clearedAtMs`]: Date.now(),
    [`participantInfo.${currentUser.uid}.unreadCount`]: 0,
  });
  $("messages").innerHTML = `<div class="empty-chat"><p>Chat cleared from your view.</p></div>`;
};

// Tabs & Search
$("tab-chats").onclick = () => { activeTab = "chats"; $("tab-chats").classList.add("active"); $("tab-groups").classList.remove("active"); renderList(); };
$("tab-groups").onclick = () => { activeTab = "groups"; $("tab-groups").classList.add("active"); $("tab-chats").classList.remove("active"); renderList(); };
$("list-search").oninput = renderList;
$("btn-mobile-back").onclick = () => $("app-view").classList.remove("chat-open");
$("modal-close").onclick = () => $("modal-bg").classList.add("hidden");

async function loadDirectory() {
  const snap = await getDocs(query(collection(db, "publicProfiles"), where("accountStatus", "==", "APPROVED")));
  return snap.docs.map((d) => ({ uid: d.id, ...d.data() })).filter((u) => u.uid !== currentUser.uid);
}

async function openNewChatModal() {
  $("modal-title").textContent = "Start New Chat";
  $("modal-body").innerHTML = "Loading users…";
  $("modal-bg").classList.remove("hidden");
  const users = await loadDirectory();
  $("modal-body").innerHTML = users.length
    ? users.map((u) => `
      <div class="chat-row" data-uid="${esc(u.uid)}" data-name="${esc(u.displayName || "User")}">
        <div class="avatar">${esc((u.displayName || "U").slice(0, 1).toUpperCase())}</div>
        <div class="row-meta"><div class="row-name">${esc(u.displayName || "CodeBihin User")}</div></div>
      </div>`).join("")
    : `<p style="color:#647b82">No other approved users found.</p>`;
  $("modal-body").querySelectorAll(".chat-row").forEach((row) => {
    row.onclick = async () => {
      const peerUid = row.dataset.uid;
      const peerName = row.dataset.name;
      const convId = pairId(currentUser.uid, peerUid);
      const ref = doc(db, "conversations", convId);
      const existing = await getDoc(ref);
      if (!existing.exists()) {
        await setDoc(ref, {
          conversationId: convId,
          participants: [currentUser.uid, peerUid].sort(),
          type: "direct",
          hasMessages: false,
          lastMessageText: "",
          lastSenderUid: "",
          lastMessageAtMs: 0,
          participantInfo: {
            [currentUser.uid]: { displayName: myProfile?.displayName || "User", unreadCount: 0, clearedAtMs: 0, deleted: false },
            [peerUid]: { displayName: peerName, unreadCount: 0, clearedAtMs: 0, deleted: false },
          },
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      $("modal-bg").classList.add("hidden");
      activeTab = "chats";
      openChat({ kind: "dm", id: convId, title: peerName, peerUid, sub: "Direct conversation" });
    };
  });
}

async function openNewGroupModal() {
  $("modal-title").textContent = "Create Group";
  $("modal-body").innerHTML = "Loading members…";
  $("modal-bg").classList.remove("hidden");
  const users = await loadDirectory();
  $("modal-body").innerHTML = `
    <div class="field"><label>Group Name *</label><input id="g-name" class="input" placeholder="e.g. CodeBihin Team" /></div>
    <div class="field"><label>Description</label><input id="g-desc" class="input" placeholder="Optional description" /></div>
    <div class="field"><label>Select Members</label>
      <div style="max-height:200px;overflow-y:auto;border:1px solid #e5edf0;border-radius:12px;padding:6px">
        ${users.map((u) => `<label style="display:flex;align-items:center;gap:8px;padding:6px"><input type="checkbox" class="g-pick" value="${esc(u.uid)}" data-name="${esc(u.displayName || "User")}" /> ${esc(u.displayName || "User")}</label>`).join("")}
      </div>
    </div>
    <button id="g-submit" class="btn btn-primary" style="width:100%">Create Group</button>
  `;
  $("g-submit").onclick = async () => {
    const name = $("g-name").value.trim();
    if (!name) return alert("Enter a group name.");
    const picked = [...document.querySelectorAll(".g-pick:checked")].map((el) => ({ uid: el.value, name: el.dataset.name }));
    const memberIds = [...new Set([currentUser.uid, ...picked.map((p) => p.uid)])];
    const gRef = doc(collection(db, "groups"));
    const now = Date.now();
    await setDoc(gRef, {
      groupId: gRef.id,
      name,
      description: $("g-desc").value.trim(),
      photoUrl: "",
      ownerId: currentUser.uid,
      privacy: "PRIVATE",
      memberIds,
      memberCount: memberIds.length,
      messagePermission: "EVERYONE",
      infoPermission: "ADMINS_ONLY",
      inviteLinkEnabled: true,
      requireJoinApproval: false,
      lastMessagePreview: "Group created",
      lastSenderName: myProfile?.displayName || "Owner",
      lastMessageAtMs: now,
      createdAtMs: now,
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, "groups", gRef.id, "members", currentUser.uid), {
      userId: currentUser.uid, displayName: myProfile?.displayName || "Owner", photoUrl: "", role: "OWNER", status: "ACTIVE", muted: false, restricted: false, joinedAtMs: now,
    });
    for (const p of picked) {
      await setDoc(doc(db, "groups", gRef.id, "members", p.uid), {
        userId: p.uid, displayName: p.name, photoUrl: "", role: "MEMBER", status: "ACTIVE", muted: false, restricted: false, joinedAtMs: now,
      });
    }
    $("modal-bg").classList.add("hidden");
    activeTab = "groups";
    $("tab-groups").classList.add("active"); $("tab-chats").classList.remove("active");
    openChat({ kind: "group", id: gRef.id, title: name, sub: `${memberIds.length} members` });
  };
}

$("btn-new-chat").onclick = openNewChatModal;
$("btn-new-group").onclick = openNewGroupModal;
$("pane-cta").onclick = () => (activeTab === "groups" ? openNewGroupModal() : openNewChatModal());
