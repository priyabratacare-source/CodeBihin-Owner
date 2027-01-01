import { collection, query, limit, getDocs } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db, requireOwnerSession } from "../auth-guard.js";
import { getDashboardStats } from "../owner-api.js";
import { renderShell, escapeHtml, formatDate, showToast, beginBgSync, endBgSync } from "../layout.js";

renderShell("Security & Audit Logs", sessionStorage.getItem("cb_owner_email") || "Verifying owner…", { skipBadges: true });

let allLogs = [];

function renderLogs() {
  const q = document.getElementById("log-filter").value.toLowerCase();
  const rows = allLogs.filter((l) =>
    !q || [l.action, l.actorUid, l.actorEmail, l.ipAddress, l.targetUid, l.reason].some((v) =>
      String(v || "").toLowerCase().includes(q)
    )
  );
  const tbody = document.getElementById("logs-tbody");
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="6" class="empty-state">No audit logs recorded yet.</td></tr>`;
    return;
  }
  tbody.innerHTML = rows.map((l) => `
    <tr>
      <td style="white-space:nowrap">${formatDate(l.createdAt)}</td>
      <td><span class="status-pill status-OPEN">${escapeHtml(l.action)}</span></td>
      <td>${escapeHtml(l.actorEmail || l.actorUid)}</td>
      <td><code>${escapeHtml(l.ipAddress || "unavailable")}</code></td>
      <td><code>${escapeHtml(l.targetUid || "—")}</code></td>
      <td>${escapeHtml(l.reason || "—")}</td>
    </tr>
  `).join("");
}

(async () => {
  const user = await requireOwnerSession();
  renderShell("Security & Audit Logs", user.email);
  beginBgSync("Loading audit logs…");
  const [stats, logsSnap] = await Promise.all([
    getDashboardStats(),
    getDocs(query(collection(db, "adminLogs"), limit(250))),
  ]);

  document.getElementById("db-overview-grid").innerHTML = `
    <div class="kpi-card"><div class="label">Database</div><div class="value" style="font-size:20px">(default) / nam5</div></div>
    <div class="kpi-card"><div class="label">Users Docs</div><div class="value">${stats.totalUsers}</div></div>
    <div class="kpi-card"><div class="label">Notifications</div><div class="value">${stats.sentNotifications + stats.scheduledNotifications + stats.autoNotifications}</div></div>
    <div class="kpi-card"><div class="label">Conversations</div><div class="value">${stats.totalConversations}</div></div>
    <div class="kpi-card"><div class="label">Audit Entries</div><div class="value">${logsSnap.size}</div></div>
  `;

  allLogs = logsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  allLogs.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
  document.getElementById("log-filter").oninput = renderLogs;
  renderLogs();
  endBgSync();
})().catch((e) => { endBgSync("Sync error", true); showToast(e.message, "error"); });
