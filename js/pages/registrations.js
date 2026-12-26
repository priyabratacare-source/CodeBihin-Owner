import { collection, query, orderBy, limit, getDocs } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db, requireOwnerSession, callBackend } from "../auth-guard.js";
import { renderShell, escapeHtml, formatDate, showToast, confirmDialog } from "../layout.js";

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
      try {
        await callBackend("adminApproveRegistration", { targetUid: btn.dataset.approve });
        showToast("Account approved.", "success");
        await loadData();
      } catch (e) { showToast(e.message, "error"); }
    };
  });
  tbody.querySelectorAll("[data-reject]").forEach((btn) => {
    btn.onclick = async () => {
      const res = await confirmDialog({ title: "Reject Registration", message: "Reject this request?", confirmLabel: "Reject", danger: true, askReason: true });
      if (!res) return;
      try {
        await callBackend("adminRejectRegistration", { targetUid: btn.dataset.reject, reason: res.reason });
        showToast("Account rejected.", "success");
        await loadData();
      } catch (e) { showToast(e.message, "error"); }
    };
  });
}

async function loadData() {
  const snap = await getDocs(query(collection(db, "registrationRequests"), orderBy("submittedAt", "desc"), limit(200)));
  allRows = snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
  render();
}

(async () => {
  const user = await requireOwnerSession();
  renderShell("Registration Requests", user.email);
  document.getElementById("search-input").oninput = render;
  document.getElementById("status-filter").onchange = render;
  await loadData();
})().catch((e) => showToast(e.message, "error"));
