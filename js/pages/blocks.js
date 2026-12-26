import { collection, query, orderBy, limit, getDocs } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db, requireOwnerSession, callBackend } from "../auth-guard.js";
import { renderShell, escapeHtml, formatDate, showToast, confirmDialog } from "../layout.js";

async function loadData() {
  const [blocksSnap, usersSnap] = await Promise.all([
    getDocs(query(collection(db, "adminAccountBlocks"), orderBy("updatedAt", "desc"), limit(200))),
    getDocs(query(collection(db, "users"), limit(250))),
  ]);

  const userSelect = document.getElementById("block-user-select");
  userSelect.innerHTML = `<option value="">Select user…</option>` + usersSnap.docs.map((d) => {
    const u = d.data();
    return `<option value="${escapeHtml(d.id)}">${escapeHtml(u.displayName || "User")} (${escapeHtml(u.email)}) [${escapeHtml(u.accountStatus)}]</option>`;
  }).join("");

  const tbody = document.getElementById("blocks-tbody");
  if (blocksSnap.empty) {
    tbody.innerHTML = `<tr><td colspan="6" class="empty-state">No administrative block records yet.</td></tr>`;
    return;
  }

  tbody.innerHTML = blocksSnap.docs.map((d) => {
    const b = d.data();
    return `
      <tr>
        <td><strong>${escapeHtml(b.displayName || d.id)}</strong><div style="font-size:11px;color:#64748b">${escapeHtml(b.userEmail || d.id)}</div></td>
        <td><span class="status-pill ${b.active ? "status-BLOCKED" : "status-INACTIVE"}">${b.active ? "BLOCKED" : "UNBLOCKED"}</span></td>
        <td>${escapeHtml(b.active ? (b.reason || "—") : (b.unblockReason || "—"))}</td>
        <td>${escapeHtml(b.adminEmail || b.adminUid || "—")}</td>
        <td>${formatDate(b.updatedAt || b.blockedAt)}</td>
        <td>
          ${b.active
            ? `<button class="btn btn-success btn-sm" data-unblock="${escapeHtml(d.id)}">Unblock</button>`
            : `<button class="btn btn-danger btn-sm" data-reblock="${escapeHtml(d.id)}">Re-block</button>`}
        </td>
      </tr>
    `;
  }).join("");

  tbody.querySelectorAll("[data-unblock]").forEach((btn) => {
    btn.onclick = async () => {
      const res = await confirmDialog({ title: "Unblock Account", message: "Remove administrative block? Pending/Rejected accounts remain unapproved.", confirmLabel: "Unblock", askReason: true });
      if (!res) return;
      try { await callBackend("adminUnblockAccount", { targetUid: btn.dataset.unblock, reason: res.reason }); showToast("Unblocked.", "success"); loadData(); }
      catch (e) { showToast(e.message, "error"); }
    };
  });
  tbody.querySelectorAll("[data-reblock]").forEach((btn) => {
    btn.onclick = async () => {
      const res = await confirmDialog({ title: "Block Account", message: "Block account and revoke refresh tokens?", confirmLabel: "Block", danger: true, askReason: true });
      if (!res) return;
      try { await callBackend("adminBlockAccount", { targetUid: btn.dataset.reblock, reason: res.reason }); showToast("Blocked.", "success"); loadData(); }
      catch (e) { showToast(e.message, "error"); }
    };
  });
}

(async () => {
  const user = await requireOwnerSession();
  renderShell("Account Block Management", user.email);
  document.getElementById("apply-block-btn").onclick = async () => {
    const targetUid = document.getElementById("block-user-select").value;
    const action = document.getElementById("block-action-select").value;
    const reason = document.getElementById("block-reason").value.trim();
    if (!targetUid) { showToast("Select a user first.", "error"); return; }
    try {
      const fn = action === "SUSPEND" ? "adminSuspendAccount" : "adminBlockAccount";
      await callBackend(fn, { targetUid, reason: reason || "Restricted by owner." });
      document.getElementById("block-reason").value = "";
      showToast(`Account ${action === "SUSPEND" ? "suspended" : "blocked"}.`, "success");
      loadData();
    } catch (e) { showToast(e.message, "error"); }
  };
  await loadData();
})().catch((e) => showToast(e.message, "error"));
