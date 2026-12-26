import { collection, query, limit, getDocs } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db, requireOwnerSession } from "../auth-guard.js";
import { blockAccount, unblockAccount, suspendAccount, reactivateAccount, deleteUserAccount } from "../owner-api.js";
import { renderShell, escapeHtml, formatDate, showToast, confirmDialog } from "../layout.js";

let allUsers = [];

function render() {
  const q = document.getElementById("search-input").value.toLowerCase();
  const status = document.getElementById("status-filter").value;
  const rows = allUsers.filter((u) => {
    const st = u.accountStatus || "PENDING_APPROVAL";
    const matchStatus = status === "ALL" || st === status;
    const matchText = !q || [u.displayName, u.email, u.uid].some((v) => String(v || "").toLowerCase().includes(q));
    return matchStatus && matchText;
  });

  const tbody = document.getElementById("users-tbody");
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="6" class="empty-state">No users match your filter.</td></tr>`;
    return;
  }

  tbody.innerHTML = rows.map((u) => {
    const st = u.accountStatus || "PENDING_APPROVAL";
    return `
      <tr>
        <td><strong>${escapeHtml(u.displayName || "Unnamed")}</strong><div style="font-size:11px;color:#64748b">${escapeHtml(u.uid)}</div></td>
        <td>${escapeHtml(u.email)}</td>
        <td>${escapeHtml(u.phoneE164Masked || u.phone || "—")}</td>
        <td><span class="status-pill status-${escapeHtml(st)}">${escapeHtml(st)}</span></td>
        <td>${formatDate(u.createdAt)}</td>
        <td>
          <div class="btn-group">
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

  tbody.querySelectorAll("[data-block]").forEach((btn) => {
    btn.onclick = async () => {
      const res = await confirmDialog({ title: "Block Account", message: "Blocks all messaging access and records this action with IP in audit logs.", confirmLabel: "Block Account", danger: true, askReason: true });
      if (!res) return;
      try { await blockAccount(btn.dataset.block, res.reason); showToast("Account blocked.", "success"); await loadData(); }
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
      const res = await confirmDialog({ title: "Suspend Account", message: "Temporarily suspend access for this user.", confirmLabel: "Suspend", danger: true, askReason: true });
      if (!res) return;
      try { await suspendAccount(btn.dataset.suspend, res.reason); showToast("Account suspended.", "success"); await loadData(); }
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
      const res = await confirmDialog({ title: "Delete User Profile Records?", message: "Deletes Firestore profile & index docs. In free Spark mode, also remove the Firebase Auth user manually in Firebase Console if desired.", confirmLabel: "Delete", danger: true, askReason: true });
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
  render();
}

(async () => {
  const user = await requireOwnerSession();
  renderShell("User Management", user.email);
  document.getElementById("search-input").oninput = render;
  document.getElementById("status-filter").onchange = render;
  await loadData();
})().catch((e) => showToast(e.message, "error"));
