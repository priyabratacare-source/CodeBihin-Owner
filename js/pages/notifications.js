import { collection, getDocs, limit, query } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db, requireOwnerSession } from "../auth-guard.js";
import {
  createNotification,
  updateNotification,
  deleteNotification,
  dispatchDueScheduledNotifications,
} from "../owner-api.js";
import { renderShell, escapeHtml, formatDate, showToast, confirmDialog } from "../layout.js";

let allNotifications = [];
let usersList = [];

function toDateTimeLocal(ts) {
  if (!ts) return "";
  const d = typeof ts.toDate === "function" ? ts.toDate() : new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function updateModeFields() {
  const mode = document.getElementById("notif-mode").value;
  const isEditing = Boolean(document.getElementById("edit-id").value);
  document.getElementById("schedule-wrap").style.display = mode === "SCHEDULED" ? "block" : "none";
  document.getElementById("auto-wrap").style.display = mode === "AUTO" ? "block" : "none";
  document.getElementById("status-override-wrap").style.display = isEditing || mode === "AUTO" ? "block" : "none";
  const btn = document.getElementById("submit-notif-btn");
  if (isEditing) btn.textContent = "Save Changes";
  else if (mode === "INSTANT") btn.textContent = "Send Notification Now";
  else if (mode === "SCHEDULED") btn.textContent = "Schedule Notification";
  else btn.textContent = "Save Auto Notification Rule";
}

function resetForm() {
  document.getElementById("notif-form").reset();
  document.getElementById("edit-id").value = "";
  document.getElementById("form-heading").textContent = "Write Notification";
  document.getElementById("cancel-edit-btn").style.display = "none";
  document.getElementById("target-user-wrap").style.display = "none";
  updateModeFields();
}

function renderKpis() {
  const sent = allNotifications.filter((n) => n.status === "SENT").length;
  const scheduled = allNotifications.filter((n) => n.status === "SCHEDULED").length;
  const autoActive = allNotifications.filter((n) => n.mode === "AUTO" && n.status === "ACTIVE").length;
  const paused = allNotifications.filter((n) => n.status === "PAUSED").length;
  document.getElementById("notif-kpis").innerHTML = `
    <div class="kpi-card success"><div class="label">Sent Notifications</div><div class="value">${sent}</div></div>
    <div class="kpi-card warn"><div class="label">Scheduled Queue</div><div class="value">${scheduled}</div></div>
    <div class="kpi-card accent"><div class="label">Active Auto Rules</div><div class="value">${autoActive}</div></div>
    <div class="kpi-card"><div class="label">Paused / Draft</div><div class="value">${paused}</div></div>
  `;
}

function renderTable() {
  const q = document.getElementById("search-input").value.toLowerCase();
  const filter = document.getElementById("mode-filter").value;
  const rows = allNotifications.filter((n) => {
    const matchFilter =
      filter === "ALL" ||
      (filter === "AUTO" ? n.mode === "AUTO" : n.status === filter);
    const matchText = !q || [n.title, n.body, n.targetLabel, n.autoTrigger].some((v) =>
      String(v || "").toLowerCase().includes(q)
    );
    return matchFilter && matchText;
  });

  const tbody = document.getElementById("notif-tbody");
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="6" class="empty-state">No notifications yet. Write one using the form on the right.</td></tr>`;
    return;
  }

  tbody.innerHTML = rows.map((n) => {
    const timeLabel = n.mode === "SCHEDULED" && n.scheduledFor
      ? `Scheduled: ${formatDate(n.scheduledFor)}`
      : n.sentAt
        ? `Sent: ${formatDate(n.sentAt)}`
        : formatDate(n.updatedAt || n.createdAt);
    const badgeClass = n.status === "SENT" || n.status === "ACTIVE"
      ? "status-APPROVED"
      : n.status === "SCHEDULED"
        ? "status-PENDING_APPROVAL"
        : "status-CLOSED";
    return `
      <tr>
        <td style="max-width:260px">
          <strong>${escapeHtml(n.title)}</strong>
          ${n.priority === "high" ? `<span class="status-pill status-BLOCKED" style="margin-left:4px">HIGH</span>` : ""}
          <div style="font-size:12px;color:#64748b;margin-top:2px;white-space:normal">${escapeHtml(n.body)}</div>
        </td>
        <td>${escapeHtml(n.targetLabel || "All Users")}</td>
        <td>${escapeHtml(n.mode)}${n.autoTrigger ? `<div style="font-size:11px;color:#64748b">${escapeHtml(n.autoTrigger)}</div>` : ""}</td>
        <td><span class="status-pill ${badgeClass}">${escapeHtml(n.status)}</span></td>
        <td style="font-size:12px">${timeLabel}</td>
        <td>
          <div class="btn-group">
            ${n.status === "SCHEDULED" ? `<button class="btn btn-primary btn-sm" data-sendnow="${escapeHtml(n.id)}">Send Now</button>` : ""}
            ${n.mode === "AUTO" ? `<button class="btn btn-sm" data-toggle="${escapeHtml(n.id)}">${n.status === "ACTIVE" ? "Pause" : "Activate"}</button>` : ""}
            <button class="btn btn-sm" data-edit="${escapeHtml(n.id)}">Edit</button>
            <button class="btn btn-danger btn-sm" data-del="${escapeHtml(n.id)}">Delete</button>
          </div>
        </td>
      </tr>
    `;
  }).join("");

  tbody.querySelectorAll("[data-sendnow]").forEach((btn) => {
    btn.onclick = async () => {
      const n = allNotifications.find((x) => x.id === btn.dataset.sendnow);
      if (!n) return;
      try {
        await updateNotification(n.id, { ...n, mode: "INSTANT", status: "SENT", scheduledFor: null });
        showToast("Notification marked SENT now!", "success");
        await loadData();
      } catch (e) { showToast(e.message, "error"); }
    };
  });

  tbody.querySelectorAll("[data-toggle]").forEach((btn) => {
    btn.onclick = async () => {
      const n = allNotifications.find((x) => x.id === btn.dataset.toggle);
      if (!n) return;
      const nextStatus = n.status === "ACTIVE" ? "PAUSED" : "ACTIVE";
      try {
        await updateNotification(n.id, { ...n, status: nextStatus });
        showToast(`Auto rule set to ${nextStatus}.`, "success");
        await loadData();
      } catch (e) { showToast(e.message, "error"); }
    };
  });

  tbody.querySelectorAll("[data-edit]").forEach((btn) => {
    btn.onclick = () => {
      const n = allNotifications.find((x) => x.id === btn.dataset.edit);
      if (!n) return;
      document.getElementById("edit-id").value = n.id;
      document.getElementById("form-heading").textContent = "Edit Notification";
      document.getElementById("cancel-edit-btn").style.display = "inline-flex";
      document.getElementById("notif-title").value = n.title || "";
      document.getElementById("notif-body").value = n.body || "";
      document.getElementById("notif-target-type").value = n.targetType || "ALL";
      document.getElementById("target-user-wrap").style.display = n.targetType === "USER" ? "block" : "none";
      document.getElementById("notif-target-uid").value = n.targetUid || "";
      document.getElementById("notif-mode").value = n.mode || "INSTANT";
      document.getElementById("notif-schedule").value = toDateTimeLocal(n.scheduledFor);
      document.getElementById("notif-auto-trigger").value = n.autoTrigger || "WELCOME_ON_APPROVAL";
      document.getElementById("notif-priority").value = n.priority || "normal";
      document.getElementById("notif-status").value = n.status || "ACTIVE";
      updateModeFields();
      document.getElementById("notif-title").focus();
    };
  });

  tbody.querySelectorAll("[data-del]").forEach((btn) => {
    btn.onclick = async () => {
      const n = allNotifications.find((x) => x.id === btn.dataset.del);
      if (!n) return;
      const res = await confirmDialog({
        title: "Delete Notification?",
        message: `Delete "${n.title}" permanently? This action is recorded in audit logs.`,
        confirmLabel: "Delete",
        danger: true,
      });
      if (!res) return;
      try {
        await deleteNotification(n.id, n.title);
        showToast("Notification deleted.", "success");
        await loadData();
      } catch (e) { showToast(e.message, "error"); }
    };
  });
}

async function loadData() {
  const [notifSnap, usersSnap] = await Promise.all([
    getDocs(query(collection(db, "notifications"), limit(200))),
    getDocs(query(collection(db, "users"), limit(250))),
  ]);

  usersList = usersSnap.docs.map((d) => ({ uid: d.id, ...d.data() }));
  const userSelect = document.getElementById("notif-target-uid");
  userSelect.innerHTML = `<option value="">Select user…</option>` + usersList.map((u) =>
    `<option value="${escapeHtml(u.uid)}">${escapeHtml(u.displayName || "User")} (${escapeHtml(u.email || u.uid)})</option>`
  ).join("");

  allNotifications = notifSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  allNotifications.sort((a, b) => {
    const am = a.updatedAt?.toMillis?.() || a.createdAt?.toMillis?.() || 0;
    const bm = b.updatedAt?.toMillis?.() || b.createdAt?.toMillis?.() || 0;
    return bm - am;
  });

  renderKpis();
  renderTable();
}

(async () => {
  const user = await requireOwnerSession();
  renderShell("Notifications Center", user.email);

  // Auto-dispatch any overdue scheduled notifications on open
  try {
    const count = await dispatchDueScheduledNotifications();
    if (count > 0) showToast(`Dispatched ${count} due scheduled notification(s).`, "success");
  } catch { /* ignore on empty */ }

  document.getElementById("notif-target-type").onchange = (e) => {
    document.getElementById("target-user-wrap").style.display = e.target.value === "USER" ? "block" : "none";
  };
  document.getElementById("notif-mode").onchange = updateModeFields;
  document.getElementById("cancel-edit-btn").onclick = resetForm;
  document.getElementById("search-input").oninput = renderTable;
  document.getElementById("mode-filter").onchange = renderTable;

  document.getElementById("dispatch-due-btn").onclick = async () => {
    try {
      const count = await dispatchDueScheduledNotifications();
      showToast(count > 0 ? `Dispatched ${count} due notification(s)!` : "No scheduled notifications are due yet.", count > 0 ? "success" : "");
      await loadData();
    } catch (e) { showToast(e.message, "error"); }
  };

  document.getElementById("notif-form").onsubmit = async (e) => {
    e.preventDefault();
    const editId = document.getElementById("edit-id").value;
    const title = document.getElementById("notif-title").value.trim();
    const body = document.getElementById("notif-body").value.trim();
    const targetType = document.getElementById("notif-target-type").value;
    const targetUid = targetType === "USER" ? document.getElementById("notif-target-uid").value : "";
    const mode = document.getElementById("notif-mode").value;
    const scheduledFor = mode === "SCHEDULED" ? document.getElementById("notif-schedule").value : "";
    const autoTrigger = mode === "AUTO" ? document.getElementById("notif-auto-trigger").value : "";
    const priority = document.getElementById("notif-priority").value;

    if (title.length < 2 || body.length < 2) {
      showToast("Title and message must be at least 2 characters.", "error");
      return;
    }
    if (targetType === "USER" && !targetUid) {
      showToast("Please select a target user.", "error");
      return;
    }
    if (mode === "SCHEDULED" && !scheduledFor) {
      showToast("Please pick a scheduled date and time.", "error");
      return;
    }

    const pickedUser = usersList.find((u) => u.uid === targetUid);
    const targetLabel = targetType === "ALL"
      ? "All Users"
      : (pickedUser?.displayName || pickedUser?.email || targetUid);

    const status = editId
      ? document.getElementById("notif-status").value
      : (mode === "INSTANT" ? "SENT" : mode === "SCHEDULED" ? "SCHEDULED" : document.getElementById("notif-status").value || "ACTIVE");

    const payload = { title, body, targetType, targetUid, targetLabel, mode, autoTrigger, scheduledFor, priority, status };
    const submitBtn = document.getElementById("submit-notif-btn");
    submitBtn.disabled = true;
    try {
      if (editId) {
        await updateNotification(editId, payload);
        showToast("Notification updated.", "success");
      } else {
        await createNotification(payload);
        showToast(
          mode === "INSTANT" ? "Notification sent!" : mode === "SCHEDULED" ? "Notification scheduled!" : "Auto notification rule saved!",
          "success"
        );
      }
      resetForm();
      await loadData();
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      submitBtn.disabled = false;
    }
  };

  updateModeFields();
  await loadData();
  // Auto-check scheduled queue every 60s while portal is open
  setInterval(async () => {
    try {
      const c = await dispatchDueScheduledNotifications();
      if (c > 0) {
        showToast(`Auto-dispatched ${c} scheduled notification(s).`, "success");
        await loadData();
      }
    } catch { /* silent */ }
  }, 60_000);
})().catch((e) => showToast(e.message, "error"));
