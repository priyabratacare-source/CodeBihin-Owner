import { collection, query, limit, getDocs } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db, requireOwnerSession } from "../auth-guard.js";
import { blockAccount, unblockAccount, suspendAccount } from "../owner-api.js";
import { renderShell, escapeHtml, formatDate, showToast, confirmDialog, beginBgSync, endBgSync } from "../layout.js";

renderShell("Account Block Management", sessionStorage.getItem("cb_owner_email") || "Verifying owner…", { skipBadges: true });

async function loadData() {
  const [blocksSnap, usersSnap] = await Promise.all([
    getDocs(query(collection(db, "adminAccountBlocks"), limit(200))),
    getDocs(query(collection(db, "users"), limit(250))),
  ]);

  const userSelect = document.getElementById("block-user-select");
  userSelect.innerHTML = `<option value="">Select user…</option>` + usersSnap.docs.map((d) => {
    const u = d.data();
    return `<option value="${escapeHtml(d.id)}">${escapeHtml(u.displayName || "User")} (${escapeHtml(u.email)}) [${escapeHtml(u.accountStatus || "PENDING_APPROVAL")}]</option>`;
  }).join("");

  const tbody = document.getElementById("blocks-tbody");
  if (blocksSnap.empty) {
    tbody.innerHTML = `<tr><td colspan="6" class="empty-state">No administrative block records yet.</td></tr>`;
    return;
  }

  const docs = blocksSnap.docs.sort((a, b) => (b.data().updatedAt?.toMillis?.() || 0) - (a.data().updatedAt?.toMillis?.() || 0));
  tbody.innerHTML = docs.map((d) => {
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
      try { await unblockAccount(btn.dataset.unblock, res.reason); showToast("Unblocked.", "success"); loadData(); }
      catch (e) { showToast(e.message, "error"); }
    };
  });
  tbody.querySelectorAll("[data-reblock]").forEach((btn) => {
    btn.onclick = async () => {
      const res = await confirmDialog({ title: "Block Account", message: "Block this account?", confirmLabel: "Block", danger: true, askReason: true });
      if (!res) return;
      try { await blockAccount(btn.dataset.reblock, res.reason); showToast("Blocked.", "success"); loadData(); }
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
      beginBgSync("Updating account…");
      if (action === "SUSPEND") await suspendAccount(targetUid, reason || "Suspended by owner.");
      else await blockAccount(targetUid, reason || "Blocked by owner.");
      document.getElementById("block-reason").value = "";
      showToast(`Account ${action === "SUSPEND" ? "suspended" : "blocked"}.`, "success");
      await loadData();
      endBgSync("Saved");
    } catch (e) { endBgSync("Error", true); showToast(e.message, "error"); }
  };
  beginBgSync("Loading blocks…");
  try { await loadData(); endBgSync(); }
  catch (e) { endBgSync("Sync error", true); showToast(e.message, "error"); }
})().catch((e) => { endBgSync("Auth error", true); showToast(e.message, "error"); });
