import { collection, query, orderBy, limit, getDocs } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db, requireOwnerSession, callBackend } from "../auth-guard.js";
import { renderShell, escapeHtml, formatDate, showToast } from "../layout.js";

let allLogs = [];

function renderLogs() {
  const q = document.getElementById("log-filter").value.toLowerCase();
  const rows = allLogs.filter((l) => !q || [l.action, l.actorUid, l.actorEmail, l.targetUid, l.reason].some((v) => String(v || "").toLowerCase().includes(q)));
  const tbody = document.getElementById("logs-tbody");
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="5" class="empty-state">No audit logs found.</td></tr>`;
    return;
  }
  tbody.innerHTML = rows.map((l) => `
    <tr>
      <td>${formatDate(l.createdAt)}</td>
      <td><span class="status-pill status-OPEN">${escapeHtml(l.action)}</span></td>
      <td>${escapeHtml(l.actorEmail || l.actorUid)}</td>
      <td><code>${escapeHtml(l.targetUid || "—")}</code></td>
      <td>${escapeHtml(l.reason || "—")}</td>
    </tr>
  `).join("");
}

(async () => {
  const user = await requireOwnerSession();
  renderShell("Security Logs & Database Overview", user.email);
  const [stats, logsSnap] = await Promise.all([
    callBackend("adminGetDashboardStats"),
    getDocs(query(collection(db, "adminLogs"), orderBy("createdAt", "desc"), limit(200))),
  ]);

  document.getElementById("db-overview-grid").innerHTML = `
    <div class="kpi-card"><div class="label">Database</div><div class="value" style="font-size:20px">nam5</div></div>
    <div class="kpi-card"><div class="label">Users Docs</div><div class="value">${stats.totalUsers}</div></div>
    <div class="kpi-card"><div class="label">Phone Packet Buckets</div><div class="value">${stats.phonePacketBuckets}</div></div>
    <div class="kpi-card"><div class="label">Conversations</div><div class="value">${stats.totalConversations}</div></div>
    <div class="kpi-card"><div class="label">Backup Records</div><div class="value">${stats.backupRecords}</div></div>
  `;

  allLogs = logsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  document.getElementById("log-filter").oninput = renderLogs;
  renderLogs();
})().catch((e) => showToast(e.message, "error"));
