import { collection, query, limit, getDocs } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db, requireOwnerSession } from "../auth-guard.js";
import { approveRegistration, rejectRegistration } from "../owner-api.js";
import { renderShell, escapeHtml, formatDate, showToast, confirmDialog, beginBgSync, endBgSync } from "../layout.js";

renderShell("Registration Requests", sessionStorage.getItem("cb_owner_email") || "Verifying owner…", { skipBadges: true });

let allRows = [];

function render() {
  const q = document.getElementById("search-input").value.toLowerCase();
  const status = document.getElementById("status-filter").value;
  const rows = allRows.filter((r) => {
    const matchStatus = status === "ALL" || r.status === status;
    const matchText = !q || [r.fullName, r.email, r.phonePacket, r.uid].some((v) => String(v || "").toLowerCase().includes(q));
    return matchStatus && matchText;
  });

  const tbody = document.getElementById("reg-tbody");
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="7" class="empty-state">No matching registration requests.</td></tr>`;
    return;
  }

  tbody.innerHTML = rows.map((r) => `
    <tr>
      <td><strong>${escapeHtml(r.fullName || "Unnamed")}</strong><div style="font-size:11px;color:#64748b">${escapeHtml(r.uid)}</div></td>
      <td>${escapeHtml(r.email)}</td>
      <td>${escapeHtml(r.phoneMasked || "—")} <span class="status-pill status-CLOSED">P-${escapeHtml(r.phonePacket || "--")}</span></td>
      <td>${r.emailVerified ? "Email ✓" : "Email ✗"} / ${r.phoneVerified ? "OTP ✓" : "OTP Pending"}</td>
      <td><span class="status-pill status-${escapeHtml(r.status)}">${escapeHtml(r.status)}</span></td>
      <td>${formatDate(r.submittedAt)}</td>
      <td>
        <div class="btn-group">
          ${r.status !== "APPROVED" ? `<button class="btn btn-primary btn-sm" data-approve="${escapeHtml(r.uid)}">Approve</button>` : ""}
          ${r.status !== "REJECTED" ? `<button class="btn btn-sm" data-reject="${escapeHtml(r.uid)}">Reject</button>` : ""}
        </div>
      </td>
    </tr>
  `).join("");

  tbody.querySelectorAll("[data-approve]").forEach((btn) => {
    btn.onclick = async () => {
      try { await approveRegistration(btn.dataset.approve); showToast("Account approved.", "success"); await loadData(); }
      catch (e) { showToast(e.message, "error"); }
    };
  });
  tbody.querySelectorAll("[data-reject]").forEach((btn) => {
    btn.onclick = async () => {
      const res = await confirmDialog({ title: "Reject Registration", message: "Reject this request?", confirmLabel: "Reject", danger: true, askReason: true });
      if (!res) return;
      try { await rejectRegistration(btn.dataset.reject, res.reason); showToast("Account rejected.", "success"); await loadData(); }
      catch (e) { showToast(e.message, "error"); }
    };
  });
}

async function loadData() {
  const snap = await getDocs(query(collection(db, "registrationRequests"), limit(200)));
  allRows = snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
  allRows.sort((a, b) => (b.submittedAt?.toMillis?.() || 0) - (a.submittedAt?.toMillis?.() || 0));
  render();
}

(async () => {
  const user = await requireOwnerSession();
  renderShell("Registration Requests", user.email);
  document.getElementById("search-input").oninput = render;
  document.getElementById("status-filter").onchange = render;
  beginBgSync("Loading requests…");
  try { await loadData(); endBgSync(); }
  catch (e) { endBgSync("Sync error", true); showToast(e.message, "error"); }
})().catch((e) => { endBgSync("Auth error", true); showToast(e.message, "error"); });
