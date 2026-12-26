import { collection, query, orderBy, limit, getDocs } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db, requireOwnerSession, callBackend } from "../auth-guard.js";
import { renderShell, escapeHtml, formatDate, showToast, confirmDialog } from "../layout.js";

let allUsers = [];

function render() {
  const q = document.getElementById("search-input").value.toLowerCase();
  const status = document.getElementById("status-filter").value;
  const rows = allUsers.filter((u) => {
    const matchStatus = status === "ALL" || u.accountStatus === status;
    const matchText = !q || [u.displayName, u.email, u.uid].some((v) => String(v || "").toLowerCase().includes(q));
    return matchStatus && matchText;
  });

  const tbody = document.getElementById("users-tbody");
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="6" class="empty-state">No users match your filter.</td></tr>`;
    return;
  }

  tbody.innerHTML = rows.map((u) => `
    <tr>
      <td><strong>${escapeHtml(u.displayName || "Unnamed")}</strong><div style="font-size:11px;color:#64748b">${escapeHtml(u.uid)}</div></td>
      <td>${escapeHtml(u.email)}</td>
      <td>${escapeHtml(u.phoneE164Masked || "—")}</td>
      <td><span class="status-pill status-${escapeHtml(u.accountStatus)}">${escapeHtml(u.accountStatus)}</span></td>
      <td>${formatDate(u.createdAt)}</td>
      <td>
        <div class="btn-group">
          ${u.accountStatus !== "BLOCKED"
            ? `<button class="btn btn-sm" data-block="${escapeHtml(u.uid)}">Block</button>`
            : `<button class="btn btn-success btn-sm" data-unblock="${escapeHtml(u.uid)}">Unblock</button>`}
          ${u.accountStatus === "SUSPENDED"
            ? `<button class="btn btn-primary btn-sm" data-reactivate="${escapeHtml(u.uid)}">Reactivate</button>`
            : `<button class="btn btn-sm" data-suspend="${escapeHtml(u.uid)}">Suspend</button>`}
          <button class="btn btn-danger btn-sm" data-delete="${escapeHtml(u.uid)}">Delete</button>
        </div>
      </td>
    </tr>
  `).join("");

  tbody.querySelectorAll("[data-block]").forEach((btn) => {
    btn.onclick = async () => {
      const res = await confirmDialog({ title: "Block Account", message: "This revokes active sessions and blocks all messaging access.", confirmLabel: "Block Account", danger: true, askReason: true });
      if (!res) return;
      try { await callBackend("adminBlockAccount", { targetUid: btn.dataset.block, reason: res.reason }); showToast("Account blocked.", "success"); await loadData(); }
      catch (e) { showToast(e.message, "error"); }
    };
  });
  tbody.querySelectorAll("[data-unblock]").forEach((btn) => {
    btn.onclick = async () => {
      const res = await confirmDialog({ title: "Unblock Account", message: "Restores previous account status (does not auto-approve pending/rejected accounts).", confirmLabel: "Unblock", askReason: true });
      if (!res) return;
      try { await callBackend("adminUnblockAccount", { targetUid: btn.dataset.unblock, reason: res.reason }); showToast("Account unblocked.", "success"); await loadData(); }
      catch (e) { showToast(e.message, "error"); }
    };
  });
  tbody.querySelectorAll("[data-suspend]").forEach((btn) => {
    btn.onclick = async () => {
      const res = await confirmDialog({ title: "Suspend Account", message: "Temporarily suspend access for this user.", confirmLabel: "Suspend", danger: true, askReason: true });
      if (!res) return;
      try { await callBackend("adminSuspendAccount", { targetUid: btn.dataset.suspend, reason: res.reason }); showToast("Account suspended.", "success"); await loadData(); }
      catch (e) { showToast(e.message, "error"); }
    };
  });
  tbody.querySelectorAll("[data-reactivate]").forEach((btn) => {
    btn.onclick = async () => {
      try { await callBackend("adminReactivateAccount", { targetUid: btn.dataset.reactivate }); showToast("Account reactivated.", "success"); await loadData(); }
      catch (e) { showToast(e.message, "error"); }
    };
  });
  tbody.querySelectorAll("[data-delete]").forEach((btn) => {
    btn.onclick = async () => {
      const res = await confirmDialog({ title: "Delete Account Permanently?", message: "Deletes the Firebase Auth user, profile, and phone index. This cannot be undone.", confirmLabel: "Delete Permanently", danger: true, askReason: true });
      if (!res) return;
      try { await callBackend("adminDeleteUserAccount", { targetUid: btn.dataset.delete, reason: res.reason }); showToast("Account deleted.", "success"); await loadData(); }
      catch (e) { showToast(e.message, "error"); }
    };
  });
}

async function loadData() {
  const snap = await getDocs(query(collection(db, "users"), orderBy("createdAt", "desc"), limit(250)));
  allUsers = snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
  render();
}

(async () => {
  const user = await requireOwnerSession();
  renderShell("User Management", user.email);
  document.getElementById("search-input").oninput = render;
  document.getElementById("status-filter").onchange = render;
  await loadData();
})().catch((e) => showToast(e.message, "error"));
