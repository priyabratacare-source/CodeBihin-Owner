import { collection, query, where, limit, getDocs } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db, requireOwnerSession } from "../auth-guard.js";
import { getDashboardStats, approveRegistration, rejectRegistration, dispatchDueScheduledNotifications } from "../owner-api.js";
import { renderShell, escapeHtml, formatDate, showToast, confirmDialog } from "../layout.js";

import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "../supabase-config.js";

renderShell("Dashboard", sessionStorage.getItem("cb_owner_email") || "Verifying owner…", { skipBadges: true });

function prefetchLocationsBackground() {
  Promise.allSettled([
    fetch(`${SUPABASE_URL}/rest/v1/live_locations?room_id=eq.internal_map&order=updated_at_ms.desc`, {
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}`,
      },
    }).then((r) => (r.ok ? r.json() : [])),
    getDocs(collection(db, "publicProfiles")),
  ]).then(([locRes, usersRes]) => {
    const users = {};
    const locByUid = new Map();
    if (usersRes.status === "fulfilled") {
      usersRes.value.docs.forEach((d) => { users[d.id] = d.data(); });
    }
    if (locRes.status === "fulfilled" && Array.isArray(locRes.value)) {
      locRes.value.forEach((r) => locByUid.set(r.user_id, r));
    }
    Object.entries(users).forEach(([uid, u]) => {
      if (!locByUid.has(uid)) {
        locByUid.set(uid, { user_id: uid, display_name: u.displayName || u.email || uid, latitude: null, longitude: null, updated_at_ms: 0 });
      }
    });
    try {
      sessionStorage.setItem("cb_locations_cache_v1", JSON.stringify({ rows: [...locByUid.values()], users, ts: Date.now() }));
    } catch {}
  }).catch(() => {});
}

async function load() {
  const user = await requireOwnerSession();
  renderShell("Dashboard", user.email);
  prefetchLocationsBackground();

  // Auto-dispatch overdue scheduled notifications smoothly on dashboard open
  try {
    const dispatched = await dispatchDueScheduledNotifications();
    if (dispatched > 0) showToast(`Auto-dispatched ${dispatched} scheduled notification(s).`, "success");
  } catch { /* silent */ }

  const [stats, pendingSnap] = await Promise.all([
    getDashboardStats(),
    getDocs(query(collection(db, "registrationRequests"), where("status", "==", "PENDING_APPROVAL"), limit(12))),
  ]);

  document.getElementById("kpi-grid").innerHTML = `
    <div class="kpi-card accent"><div class="label">Total Users</div><div class="value">${stats.totalUsers}</div></div>
    <div class="kpi-card success"><div class="label">Approved Users</div><div class="value">${stats.approvedUsers}</div></div>
    <div class="kpi-card warn"><div class="label">Pending Registrations</div><div class="value">${stats.pendingRegistrations}</div></div>
    <div class="kpi-card danger"><div class="label">Blocked Accounts</div><div class="value">${stats.blockedAccounts}</div></div>
    <div class="kpi-card"><div class="label">Suspended</div><div class="value">${stats.suspendedAccounts}</div></div>
    <div class="kpi-card"><div class="label">Conversations</div><div class="value">${stats.totalConversations}</div></div>
    <div class="kpi-card accent"><div class="label">Open Tickets</div><div class="value">${stats.openSupportTickets}</div></div>
    <div class="kpi-card success"><div class="label">Notifications Sent</div><div class="value">${stats.sentNotifications}</div></div>
  `;

  document.getElementById("pending-pill").textContent = stats.pendingRegistrations;
  document.getElementById("summary-panel").innerHTML = `
    <div class="summary-row"><span class="k">Plan Mode</span><span class="v" style="color:#059669">Spark (Free)</span></div>
    <div class="summary-row"><span class="k">Approved Accounts</span><span class="v">${stats.approvedUsers}</span></div>
    <div class="summary-row"><span class="k">Scheduled Notifications</span><span class="v">${stats.scheduledNotifications}</span></div>
    <div class="summary-row"><span class="k">Active Auto Rules</span><span class="v">${stats.autoNotifications}</span></div>
    <div class="summary-row"><span class="k">Active Contact Restrictions</span><span class="v">${stats.activeRestrictions}</span></div>
    <div class="summary-row"><span class="k">Phone Packet Buckets</span><span class="v">${stats.phonePacketBuckets}</span></div>
    <div class="summary-row"><span class="k">Drive Backup Records</span><span class="v">${stats.backupRecords}</span></div>
  `;

  const listEl = document.getElementById("pending-list");
  if (pendingSnap.empty) {
    listEl.innerHTML = `<div class="empty-state">No pending registration requests right now.</div>`;
    return;
  }

  const docs = pendingSnap.docs.sort((a, b) => {
    const am = a.data().submittedAt?.toMillis?.() || 0;
    const bm = b.data().submittedAt?.toMillis?.() || 0;
    return bm - am;
  });

  listEl.innerHTML = docs.map((d) => {
    const r = d.data();
    const initial = String(r.fullName || "U").trim().charAt(0).toUpperCase();
    return `
      <div class="request-row">
        <div class="avatar">${escapeHtml(initial)}</div>
        <div class="request-meta">
          <div class="name">${escapeHtml(r.fullName || "Unnamed")}</div>
          <div class="sub">${escapeHtml(r.email)} • ${escapeHtml(r.phoneMasked || "")} • Packet ${escapeHtml(r.phonePacket || "--")} • ${formatDate(r.submittedAt)}</div>
        </div>
        <div class="btn-group">
          <button class="btn btn-primary btn-sm" data-approve="${escapeHtml(d.id)}">Approve</button>
          <button class="btn btn-sm" data-reject="${escapeHtml(d.id)}">Reject</button>
        </div>
      </div>
    `;
  }).join("");

  listEl.querySelectorAll("[data-approve]").forEach((btn) => {
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        await approveRegistration(btn.dataset.approve);
        showToast("User approved and logged.", "success");
        load();
      } catch (e) { showToast(e.message, "error"); btn.disabled = false; }
    };
  });

  listEl.querySelectorAll("[data-reject]").forEach((btn) => {
    btn.onclick = async () => {
      const res = await confirmDialog({ title: "Reject Registration", message: "Provide a reason for rejecting this registration request.", confirmLabel: "Reject", danger: true, askReason: true });
      if (!res) return;
      try {
        await rejectRegistration(btn.dataset.reject, res.reason);
        showToast("Registration rejected and logged.", "success");
        load();
      } catch (e) { showToast(e.message, "error"); }
    };
  });
}

load().catch((e) => showToast(e.message, "error"));
