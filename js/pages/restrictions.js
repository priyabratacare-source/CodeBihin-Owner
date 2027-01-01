import { collection, query, limit, getDocs } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db, requireOwnerSession } from "../auth-guard.js";
import { createContactRestriction, removeContactRestriction } from "../owner-api.js";
import { renderShell, escapeHtml, formatDate, showToast, confirmDialog, beginBgSync, endBgSync } from "../layout.js";

renderShell("User Contact Restrictions", sessionStorage.getItem("cb_owner_email") || "Verifying owner…", { skipBadges: true });

async function loadData() {
  const [resSnap, usersSnap] = await Promise.all([
    getDocs(query(collection(db, "adminContactRestrictions"), limit(200))),
    getDocs(query(collection(db, "users"), limit(250))),
  ]);

  const options = `<option value="">Select user…</option>` + usersSnap.docs.map((d) => {
    const u = d.data();
    return `<option value="${escapeHtml(d.id)}">${escapeHtml(u.displayName || "User")} (${escapeHtml(u.email)})</option>`;
  }).join("");
  document.getElementById("user-a-select").innerHTML = options;
  document.getElementById("user-b-select").innerHTML = options;

  const tbody = document.getElementById("restrictions-tbody");
  if (resSnap.empty) {
    tbody.innerHTML = `<tr><td colspan="5" class="empty-state">No mutual contact restrictions configured.</td></tr>`;
    return;
  }

  const docs = resSnap.docs.sort((a, b) => (b.data().updatedAt?.toMillis?.() || 0) - (a.data().updatedAt?.toMillis?.() || 0));
  tbody.innerHTML = docs.map((d) => {
    const r = d.data();
    return `
      <tr>
        <td><strong>${escapeHtml(r.userAName || r.userAUid)}</strong> ↔ <strong>${escapeHtml(r.userBName || r.userBUid)}</strong></td>
        <td><span class="status-pill ${r.active ? "status-ACTIVE" : "status-INACTIVE"}">${r.active ? "ACTIVE" : "REMOVED"}</span></td>
        <td>${escapeHtml(r.reason || "—")}</td>
        <td>${formatDate(r.updatedAt)}</td>
        <td>${r.active ? `<button class="btn btn-sm" data-remove="${escapeHtml(d.id)}">Remove</button>` : "—"}</td>
      </tr>
    `;
  }).join("");

  tbody.querySelectorAll("[data-remove]").forEach((btn) => {
    btn.onclick = async () => {
      const res = await confirmDialog({ title: "Remove Restriction", message: "Removing restores messaging only if neither user independently blocked the other.", confirmLabel: "Remove", askReason: true });
      if (!res) return;
      try { await removeContactRestriction(btn.dataset.remove, res.reason); showToast("Restriction removed.", "success"); loadData(); }
      catch (e) { showToast(e.message, "error"); }
    };
  });
}

(async () => {
  const user = await requireOwnerSession();
  renderShell("User Contact Restrictions", user.email);
  document.getElementById("apply-restriction-btn").onclick = async () => {
    const userAUid = document.getElementById("user-a-select").value;
    const userBUid = document.getElementById("user-b-select").value;
    const reason = document.getElementById("restriction-reason").value.trim();
    try {
      beginBgSync("Saving restriction…");
      await createContactRestriction(userAUid, userBUid, reason);
      document.getElementById("restriction-reason").value = "";
      showToast("Mutual contact restriction applied.", "success");
      await loadData();
      endBgSync("Saved");
    } catch (e) { endBgSync("Error", true); showToast(e.message, "error"); }
  };
  beginBgSync("Loading restrictions…");
  try { await loadData(); endBgSync(); }
  catch (e) { endBgSync("Sync error", true); showToast(e.message, "error"); }
})().catch((e) => { endBgSync("Auth error", true); showToast(e.message, "error"); });
