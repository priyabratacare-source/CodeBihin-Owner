import { collection, query, where, limit, getDocs, orderBy } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db, requireOwnerSession } from "../auth-guard.js";
import {
  blockAccount,
  unblockAccount,
  suspendAccount,
  reactivateAccount,
  forceLogoutUser,
  updateUserProfileOwner,
  deleteUserAccount,
  createOwnerVerifiedUser,
  verifyUserProfile,
} from "../owner-api.js";
import { renderShell, escapeHtml, formatDate, showToast, confirmDialog } from "../layout.js";

let allUsers = [];
let editingUser = null;

// Hard-lock visible Control Room sidebar immediately before async auth finishes
renderShell("User Management", sessionStorage.getItem("cb_owner_email") || "Verifying owner…", { skipBadges: true });

function copyText(text, label = "Copied") {
  if (!text) return;
  navigator.clipboard?.writeText(text)
    .then(() => showToast(`${label}: ${text}`, "success"))
    .catch(() => showToast("Copy failed — select manually.", "error"));
}

function generatePassword() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#";
  const arr = new Uint32Array(12);
  crypto.getRandomValues(arr);
  return Array.from(arr, (n) => chars[n % chars.length]).join("");
}

function switchTab(tab) {
  const isProfile = tab === "profile";
  document.getElementById("pm-panel-profile").style.display = isProfile ? "block" : "none";
  document.getElementById("pm-panel-chats").style.display = isProfile ? "none" : "block";
  document.getElementById("pm-tab-profile").className = isProfile ? "btn btn-primary btn-sm" : "btn btn-sm";
  document.getElementById("pm-tab-chats").className = isProfile ? "btn btn-sm" : "btn btn-primary btn-sm";
  if (!isProfile && editingUser) loadUserChats(editingUser.uid);
}

async function loadUserChats(uid) {
  const convEl = document.getElementById("pm-conv-list");
  const msgEl = document.getElementById("pm-msg-list");
  convEl.innerHTML = `<div class="empty-state" style="padding:18px">Loading chats…</div>`;
  msgEl.innerHTML = `<div class="empty-state" style="padding:18px">Select a conversation to view messages.</div>`;
  try {
    const snap = await getDocs(query(collection(db, "conversations"), where("participants", "array-contains", uid), limit(50)));
    if (snap.empty) {
      convEl.innerHTML = `<div class="empty-state" style="padding:18px">No chats found for this user.</div>`;
      return;
    }
    const docs = snap.docs.sort((a, b) => (b.data().updatedAt?.toMillis?.() || 0) - (a.data().updatedAt?.toMillis?.() || 0));
    convEl.innerHTML = docs.map((d) => {
      const c = d.data();
      const peerUid = (c.participants || []).find((p) => p !== uid) || "";
      const peerName = c.participantInfo?.[peerUid]?.displayName || peerUid || "Peer";
      return `
        <div class="ticket-item" data-conv="${escapeHtml(d.id)}" data-peer="${escapeHtml(peerName)}">
          <div style="font-weight:600;font-size:13px">${escapeHtml(peerName)}</div>
          <div style="font-size:11px;color:#64748b">${escapeHtml((c.lastMessageText || "No messages").slice(0, 40))}</div>
        </div>
      `;
    }).join("");
    convEl.querySelectorAll("[data-conv]").forEach((node) => {
      node.onclick = async () => {
        convEl.querySelectorAll("[data-conv]").forEach((n) => n.classList.remove("active"));
        node.classList.add("active");
        await loadConversationMessages(node.dataset.conv, uid, node.dataset.peer);
      };
    });
  } catch (e) {
    convEl.innerHTML = `<div class="empty-state" style="padding:18px;color:#dc2626">${escapeHtml(e.message)}</div>`;
  }
}

async function loadConversationMessages(convId, selectedUid, peerName) {
  const msgEl = document.getElementById("pm-msg-list");
  msgEl.innerHTML = `<div class="empty-state" style="padding:18px">Loading messages…</div>`;
  try {
    const snap = await getDocs(query(collection(db, "conversations", convId, "messages"), orderBy("createdAtMs", "asc"), limit(150)));
    if (snap.empty) {
      msgEl.innerHTML = `<div class="empty-state" style="padding:18px">No messages in this conversation.</div>`;
      return;
    }
    msgEl.innerHTML = snap.docs.map((d) => {
      const m = d.data();
      const isSelectedUser = m.senderUid === selectedUid;
      const body = m.text || (m.encryption ? "[Encrypted message]" : "[Empty]");
      return `
        <div style="margin-bottom:8px;display:flex;flex-direction:column;align-items:${isSelectedUser ? "flex-end" : "flex-start"}">
          <div style="max-width:85%;padding:8px 11px;border-radius:12px;font-size:13px;background:${isSelectedUser ? "#1565d8" : "#e2e8f0"};color:${isSelectedUser ? "#ffffff" : "#0f172a"}">
            ${escapeHtml(body)}
          </div>
          <div style="font-size:10.5px;color:#64748b;margin-top:2px">
            ${escapeHtml(isSelectedUser ? (editingUser?.displayName || "User") : peerName)} • ${formatDate(m.createdAt || m.createdAtMs)}
          </div>
        </div>
      `;
    }).join("");
    msgEl.scrollTop = msgEl.scrollHeight;
  } catch (e) {
    msgEl.innerHTML = `<div class="empty-state" style="padding:18px;color:#dc2626">${escapeHtml(e.message)}</div>`;
  }
}

function openProfileModal(u, initialTab = "profile") {
  editingUser = u;
  const st = u.accountStatus || "PENDING_APPROVAL";
  const displayPhone = u.phone || u.phoneE164Masked || "";
  document.getElementById("pm-title").textContent = `${u.displayName || "User"}`;
  document.getElementById("pm-walkie-link").href = `walkie.html?user=${encodeURIComponent(u.uid)}`;
  document.getElementById("pm-meta").innerHTML = `
    <div>
      <div><strong>UID:</strong> <code style="font-size:11px">${escapeHtml(u.uid)}</code></div>
      <div><strong>Email:</strong> ${escapeHtml(u.email || "—")}</div>
    </div>
    <div>
      ${displayPhone
        ? `<span class="phone-chip">📱 ${escapeHtml(displayPhone)} <button type="button" class="phone-copy-btn" id="pm-copy-phone">Copy</button></span>`
        : `<span style="color:#94a3b8;font-size:12px">📱 Mobile not added</span>`}
    </div>
  `;
  const copyBtn = document.getElementById("pm-copy-phone");
  if (copyBtn) copyBtn.onclick = () => copyText(displayPhone, "Mobile copied");

  document.getElementById("pm-name").value = u.displayName || "";
  document.getElementById("pm-phone").value = u.phone || "";
  document.getElementById("pm-status").value = st;
  document.getElementById("pm-reason").value = u.blockReason || u.suspendReason || u.rejectionReason || "";
  const vState = document.getElementById("pm-verify-state");
  const vReason = document.getElementById("pm-verify-reason");
  const vBtn = document.getElementById("pm-verify-btn");
  const unvBtn = document.getElementById("pm-unverify-btn");
  if (vReason) vReason.value = u.verifiedReason || "";
  const isOwnerUser = u.uid === "hSh58t8r50XwkEpqyYxkMtYQdux2" || String(u.email || "").toLowerCase() === "priyabratapatra2007@gmail.com";
  if (vState) {
    if (isOwnerUser) {
      vState.textContent = "★ Owner Verified (Gold)";
      vState.style.background = "#fef3c7";
      vState.style.color = "#b45309";
    } else if (u.verified === true) {
      vState.textContent = "✓ Official User Verified";
      vState.style.background = "#e0f2fe";
      vState.style.color = "#0369a1";
    } else {
      vState.textContent = "Not Verified";
      vState.style.background = "#e2e8f0";
      vState.style.color = "#475569";
    }
  }
  if (vBtn) vBtn.style.display = isOwnerUser ? "none" : "inline-flex";
  if (unvBtn) unvBtn.style.display = (!isOwnerUser && u.verified === true) ? "inline-flex" : "none";
  document.getElementById("profile-modal").classList.add("open");
  switchTab(initialTab);
}

function closeProfileModal() {
  editingUser = null;
  document.getElementById("profile-modal").classList.remove("open");
}

function openAddUserModal() {
  document.getElementById("add-user-form").reset();
  document.getElementById("au-send-verify").checked = true;
  document.getElementById("au-password").type = "password";
  document.getElementById("au-toggle-pw").textContent = "Show";
  const errEl = document.getElementById("au-error");
  errEl.style.display = "none";
  errEl.textContent = "";
  document.getElementById("add-user-modal").classList.add("open");
  setTimeout(() => document.getElementById("au-name").focus(), 40);
}

function closeAddUserModal() {
  document.getElementById("add-user-modal").classList.remove("open");
}

function updateStatsStrip() {
  const total = allUsers.length;
  const approved = allUsers.filter((u) => u.accountStatus === "APPROVED").length;
  const phones = allUsers.filter((u) => Boolean(u.phone || u.phoneE164Masked)).length;
  const restricted = allUsers.filter((u) => ["PENDING_APPROVAL", "BLOCKED", "SUSPENDED", "REJECTED"].includes(u.accountStatus || "PENDING_APPROVAL")).length;
  document.getElementById("us-total").textContent = String(total);
  document.getElementById("us-approved").textContent = String(approved);
  document.getElementById("us-phones").textContent = String(phones);
  document.getElementById("us-restricted").textContent = String(restricted);
}

function render() {
  const q = document.getElementById("search-input").value.toLowerCase();
  const status = document.getElementById("status-filter").value;
  const rows = allUsers.filter((u) => {
    const st = u.accountStatus || "PENDING_APPROVAL";
    const matchStatus = status === "ALL" || st === status;
    const matchText = !q || [u.displayName, u.email, u.uid, u.phoneE164Masked, u.phone].some((v) =>
      String(v || "").toLowerCase().includes(q)
    );
    return matchStatus && matchText;
  });

  document.getElementById("users-count-label").textContent = `Showing ${rows.length} of ${allUsers.length}`;

  const tbody = document.getElementById("users-tbody");
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="6" class="empty-state">No users match your search.</td></tr>`;
    return;
  }

  tbody.innerHTML = rows.map((u) => {
    const st = u.accountStatus || "PENDING_APPROVAL";
    const isOwnerRow = u.uid === "hSh58t8r50XwkEpqyYxkMtYQdux2" || String(u.email || "").toLowerCase() === "priyabratapatra2007@gmail.com";
    const badgeHtml = isOwnerRow
      ? ` <span title="Owner Verified" style="color:#f59e0b;font-weight:900">★</span>`
      : u.verified === true
      ? ` <span title="Official User Verified${u.verifiedReason ? ": " + escapeHtml(u.verifiedReason) : ""}" style="color:#1d9bf0;font-weight:900">✓</span>`
      : "";
    const rawPhone = u.phone || u.phoneE164Masked || "";
    const phoneCell = rawPhone
      ? `<span class="phone-chip">📱 ${escapeHtml(rawPhone)} <button type="button" class="phone-copy-btn" data-copy-phone="${escapeHtml(rawPhone)}">Copy</button></span>`
      : `<span style="color:#94a3b8;font-size:12px">Not added</span>`;
    return `
      <tr>
        <td style="cursor:pointer" data-edit="${escapeHtml(u.uid)}"><strong style="color:#0b4447">${escapeHtml(u.displayName || "Unnamed")}${badgeHtml}</strong><div style="font-size:11px;color:#64748b;font-family:ui-monospace,monospace">${escapeHtml(u.uid)}</div></td>
        <td>${escapeHtml(u.email)}</td>
        <td>${phoneCell}</td>
        <td><span class="status-pill status-${escapeHtml(st)}">${escapeHtml(st)}</span></td>
        <td>${formatDate(u.createdAt)}</td>
        <td>
          <div class="btn-group">
            <button class="btn btn-primary btn-sm" data-edit="${escapeHtml(u.uid)}">Profile</button>
            <button class="btn btn-sm" data-chats="${escapeHtml(u.uid)}">Chats</button>
            <a class="btn btn-sm" href="walkie.html?user=${encodeURIComponent(u.uid)}" title="Push-to-talk with this user">🎙️</a>
            ${st !== "BLOCKED"
              ? `<button class="btn btn-sm" data-block="${escapeHtml(u.uid)}">Block</button>`
              : `<button class="btn btn-success btn-sm" data-unblock="${escapeHtml(u.uid)}">Unblock</button>`}
            ${st === "SUSPENDED"
              ? `<button class="btn btn-primary btn-sm" data-reactivate="${escapeHtml(u.uid)}">Reactivate</button>`
              : `<button class="btn btn-sm" data-suspend="${escapeHtml(u.uid)}">Suspend</button>`}
            <button class="btn btn-danger btn-sm" data-delete="${escapeHtml(u.uid)}">Delete</button>
          </div>
        </td>
      </tr>
    `;
  }).join("");

  tbody.querySelectorAll("[data-copy-phone]").forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      copyText(btn.dataset.copyPhone, "Mobile copied");
    };
  });
  tbody.querySelectorAll("[data-edit]").forEach((btn) => {
    btn.onclick = () => {
      const u = allUsers.find((x) => x.uid === btn.dataset.edit);
      if (u) openProfileModal(u, "profile");
    };
  });
  tbody.querySelectorAll("[data-chats]").forEach((btn) => {
    btn.onclick = () => {
      const u = allUsers.find((x) => x.uid === btn.dataset.chats);
      if (u) openProfileModal(u, "chats");
    };
  });
  tbody.querySelectorAll("[data-block]").forEach((btn) => {
    btn.onclick = async () => {
      const res = await confirmDialog({ title: "Block Account", message: "Auto-logs out active device and blocks all messaging access.", confirmLabel: "Block Account", danger: true, askReason: true });
      if (!res) return;
      try { await blockAccount(btn.dataset.block, res.reason); showToast("Account blocked & session invalidated.", "success"); await loadData(); }
      catch (e) { showToast(e.message, "error"); }
    };
  });
  tbody.querySelectorAll("[data-unblock]").forEach((btn) => {
    btn.onclick = async () => {
      const res = await confirmDialog({ title: "Unblock Account", message: "Restores previous account status (does not auto-approve pending/rejected accounts).", confirmLabel: "Unblock", askReason: true });
      if (!res) return;
      try { await unblockAccount(btn.dataset.unblock, res.reason); showToast("Account unblocked.", "success"); await loadData(); }
      catch (e) { showToast(e.message, "error"); }
    };
  });
  tbody.querySelectorAll("[data-suspend]").forEach((btn) => {
    btn.onclick = async () => {
      const res = await confirmDialog({ title: "Suspend Account", message: "Auto-logs out their device immediately and shows Suspended screen on next login.", confirmLabel: "Suspend", danger: true, askReason: true });
      if (!res) return;
      try { await suspendAccount(btn.dataset.suspend, res.reason); showToast("Account suspended & logged out.", "success"); await loadData(); }
      catch (e) { showToast(e.message, "error"); }
    };
  });
  tbody.querySelectorAll("[data-reactivate]").forEach((btn) => {
    btn.onclick = async () => {
      try { await reactivateAccount(btn.dataset.reactivate); showToast("Account reactivated.", "success"); await loadData(); }
      catch (e) { showToast(e.message, "error"); }
    };
  });
  tbody.querySelectorAll("[data-delete]").forEach((btn) => {
    btn.onclick = async () => {
      const res = await confirmDialog({ title: "Delete User Profile Records?", message: "Deletes Firestore profile & index docs.", confirmLabel: "Delete", danger: true, askReason: true });
      if (!res) return;
      try { await deleteUserAccount(btn.dataset.delete, res.reason); showToast("User profile deleted.", "success"); await loadData(); }
      catch (e) { showToast(e.message, "error"); }
    };
  });
}

async function loadData() {
  const snap = await getDocs(query(collection(db, "users"), limit(250)));
  allUsers = snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
  allUsers.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
  updateStatsStrip();
  render();
}

(async () => {
  const user = await requireOwnerSession();
  renderShell("User Management", user.email);

  // Pre-fill ?q= from topbar quick search
  const initialQ = new URLSearchParams(location.search).get("q");
  if (initialQ) document.getElementById("search-input").value = initialQ;

  document.getElementById("search-input").oninput = render;
  document.getElementById("status-filter").onchange = render;
  document.getElementById("btn-refresh-users").onclick = loadData;
  document.getElementById("btn-open-add-user").onclick = openAddUserModal;
  document.getElementById("au-cancel").onclick = closeAddUserModal;
  document.getElementById("au-close-x").onclick = closeAddUserModal;
  document.getElementById("au-toggle-pw").onclick = () => {
    const pw = document.getElementById("au-password");
    const isHidden = pw.type === "password";
    pw.type = isHidden ? "text" : "password";
    document.getElementById("au-toggle-pw").textContent = isHidden ? "Hide" : "Show";
  };
  document.getElementById("au-gen-pw").onclick = () => {
    const pw = document.getElementById("au-password");
    pw.value = generatePassword();
    pw.type = "text";
    document.getElementById("au-toggle-pw").textContent = "Hide";
  };

  document.getElementById("add-user-form").onsubmit = async (ev) => {
    ev.preventDefault();
    const errEl = document.getElementById("au-error");
    const submitBtn = document.getElementById("au-submit");
    errEl.style.display = "none";
    errEl.textContent = "";

    const displayName = document.getElementById("au-name").value.trim();
    const email = document.getElementById("au-email").value.trim();
    const password = document.getElementById("au-password").value;
    const phoneNumber = document.getElementById("au-phone").value.trim();
    const sendVerificationEmail = document.getElementById("au-send-verify").checked;

    submitBtn.disabled = true;
    submitBtn.textContent = "Creating…";
    try {
      const created = await createOwnerVerifiedUser({
        displayName,
        email,
        password,
        phoneNumber,
        sendVerificationEmail,
        existingUsers: allUsers,
      });
      closeAddUserModal();
      const extra = created.verificationEmailSent ? " Verification email sent." : "";
      showToast(`Created & approved ${created.displayName} (${created.email}).${extra}`, "success");
      await loadData();
    } catch (e) {
      errEl.textContent = e.message || "Could not create user.";
      errEl.style.display = "block";
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "Create & Approve User";
    }
  };

  document.getElementById("pm-cancel").onclick = closeProfileModal;
  document.getElementById("pm-chats-close").onclick = closeProfileModal;
  document.getElementById("pm-tab-profile").onclick = () => switchTab("profile");
  document.getElementById("pm-tab-chats").onclick = () => switchTab("chats");
  document.getElementById("pm-force-logout").onclick = async () => {
    if (!editingUser) return;
    try {
      await forceLogoutUser(editingUser.uid, document.getElementById("pm-reason").value.trim());
      showToast("Force logout signal sent to user's device.", "success");
      closeProfileModal();
      await loadData();
    } catch (e) { showToast(e.message, "error"); }
  };
  document.getElementById("pm-save").onclick = async () => {
    if (!editingUser) return;
    const displayName = document.getElementById("pm-name").value.trim();
    const phoneNumber = document.getElementById("pm-phone").value.trim();
    const accountStatus = document.getElementById("pm-status").value;
    const reason = document.getElementById("pm-reason").value.trim();
    try {
      await updateUserProfileOwner(editingUser.uid, { displayName, phoneNumber, accountStatus, reason });
      showToast("User profile & mobile number updated.", "success");
      closeProfileModal();
      await loadData();
    } catch (e) { showToast(e.message, "error"); }
  };
  document.getElementById("pm-verify-btn")?.addEventListener("click", async () => {
    if (!editingUser) return;
    const reason = document.getElementById("pm-verify-reason")?.value.trim() || "";
    try {
      await verifyUserProfile(editingUser.uid, { verified: true, reason });
      showToast(`Official Blue Badge granted to ${editingUser.displayName || "user"}!`, "success");
      closeProfileModal();
      await loadData();
    } catch (e) { showToast(e.message, "error"); }
  });
  document.getElementById("pm-unverify-btn")?.addEventListener("click", async () => {
    if (!editingUser) return;
    try {
      await verifyUserProfile(editingUser.uid, { verified: false, reason: "Verification removed by owner." });
      showToast("Verification badge removed.", "success");
      closeProfileModal();
      await loadData();
    } catch (e) { showToast(e.message, "error"); }
  });
  await loadData();
})().catch((e) => showToast(e.message, "error"));
