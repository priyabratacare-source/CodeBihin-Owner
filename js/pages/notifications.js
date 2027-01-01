import { collection, getDocs, limit, query } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db, requireOwnerSession } from "../auth-guard.js";
import {
  createNotification,
  updateNotification,
  deleteNotification,
  dispatchDueScheduledNotifications,
  implementAppChanges,
  triggerStagedAppRelease,
  resyncNotificationsToSupabase,
} from "../owner-api.js";
import { fetchAppReleasesFromSupabase } from "../supabase-config.js";
import { renderShell, escapeHtml, formatDate, showToast, confirmDialog } from "../layout.js";

let allNotifications = [];
let usersList = [];

// Hard-lock visible Control Room sidebar immediately before async auth finishes
renderShell("Notifications Center", sessionStorage.getItem("cb_owner_email") || "Verifying owner…", { skipBadges: true });

function toDateTimeLocal(ts) {
  if (!ts) return "";
  const d = typeof ts.toDate === "function" ? ts.toDate() : new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function getSelectedParts() {
  return Array.from(document.querySelectorAll("#ota-parts-grid input[type='checkbox']:checked")).map((c) => c.value);
}

function updateOtaBadge() {
  const parts = getSelectedParts();
  const summaryLines = document.getElementById("ota-summary").value.split("\n").map((s) => s.trim()).filter(Boolean);
  const count = parts.length || summaryLines.length || 0;
  document.getElementById("ota-change-badge").textContent = `${count} ${count === 1 ? "change" : "changes"} selected`;
}

async function loadReleaseHistory() {
  const labelEl = document.getElementById("ota-latest-label");
  const wrapEl = document.getElementById("ota-history-wrap");
  const readyEl = document.getElementById("ota-ready-wrap");
  try {
    const releases = await fetchAppReleasesFromSupabase(15);
    const readyList = releases.filter((r) => r.status === "READY");
    const publishedList = releases.filter((r) => r.status !== "READY");

    if (readyEl) {
      if (readyList.length) {
        readyEl.innerHTML = readyList.map((r) => {
          const mb = r.file_size_bytes ? `${(Number(r.file_size_bytes) / 1048576).toFixed(1)} MB` : "";
          const parts = Array.isArray(r.changed_parts) ? r.changed_parts.join(", ") : "";
          const patches = Array.isArray(r.patches) ? r.patches : [];
          const p0 = patches[0];
          const deltaBadge = p0 && p0.patch_size_bytes
            ? `<span style="background:#0f766e;color:#fef08a;font-size:10.5px;font-weight:800;padding:2px 8px;border-radius:999px">⚡ Delta ${(Number(p0.patch_size_bytes) / 1048576).toFixed(2)} MB (${Math.round(Number(p0.saved_pct || 0))}% saved)</span>`
            : "";
          const changedFiles = Array.isArray(r.changed_files) ? r.changed_files : [];
          const filesNote = changedFiles.length
            ? `<div style="font-size:10.5px;color:#ccfbf1;margin-top:3px">Changed files (${changedFiles.length}${r.unchanged_entries_count ? ` • ${Number(r.unchanged_entries_count)} kept on device` : ""}): ${escapeHtml(changedFiles.slice(0, 6).join(", "))}${changedFiles.length > 6 ? "…" : ""}</div>`
            : "";
          return `
            <div style="background:rgba(25,181,175,0.22);border:1.5px solid #2dd4bf;border-radius:14px;padding:12px 14px;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
              <div style="flex:1;min-width:220px">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                  <span style="background:#fde047;color:#111827;font-size:10px;font-weight:900;padding:2px 8px;border-radius:999px">NEW VERSION READY</span>
                  <strong style="color:#fff;font-size:14.5px">${escapeHtml(r.version_label)} (Build ${Number(r.apk_version_code || 0)})</strong>
                  ${mb ? `<span style="color:#99f6e4;font-size:11.5px;font-weight:700">${mb} full</span>` : ""}
                  ${deltaBadge}
                  <span style="color:#cbd5e1;font-size:11px">• Source: ${escapeHtml(r.source || "ANTIGRAVITY")}</span>
                </div>
                <div style="color:#e6f6f6;font-size:12px;margin-top:4px">${escapeHtml(r.change_summary || parts || "New compiled APK ready to roll out.")}</div>
                ${filesNote}
                ${r.apk_url ? `<div style="font-size:10.5px;color:#99f6e4;margin-top:3px;word-break:break-all">Direct APK: <a href="${escapeHtml(r.apk_url)}" target="_blank" rel="noopener" style="color:#5eead4">${escapeHtml(r.apk_url)}</a></div>` : ""}
                <div style="font-size:10.5px;color:#94a3b8;margin-top:2px">Users on the matching base version download ONLY the changed-file patch; older versions auto-download the full APK.</div>
                <label style="display:inline-flex;align-items:center;gap:6px;margin-top:6px;font-size:11.5px;color:#fde68a;cursor:pointer;font-weight:700">
                  <input type="checkbox" data-mand-rel="${escapeHtml(r.id)}" ${r.mandatory ? "checked" : ""} />
                  Mandatory update (freeze older APK users until updated)
                </label>
              </div>
              <button type="button" class="btn btn-primary" data-trigger-release="${escapeHtml(r.id)}" style="background:#fde047;color:#052023;border:none;font-weight:900;white-space:nowrap">
                🚀 Trigger Update to All APK Users
              </button>
            </div>
          `;
        }).join("");
        readyEl.querySelectorAll("[data-trigger-release]").forEach((btn) => {
          btn.onclick = async () => {
            const rel = readyList.find((x) => x.id === btn.dataset.triggerRelease);
            if (!rel) return;
            const mandBox = readyEl.querySelector(`[data-mand-rel="${rel.id}"]`);
            const isMand = mandBox ? Boolean(mandBox.checked) : Boolean(rel.mandatory);
            const ok = await confirmDialog(
              `Trigger ${rel.version_label} (Build ${rel.apk_version_code || 0}) as ${isMand ? "MANDATORY (freezes older apps)" : "OPTIONAL"} update to ALL Android users now?`
            );
            if (!ok) return;
            btn.disabled = true;
            btn.textContent = "Triggering…";
            try {
              await triggerStagedAppRelease(rel, isMand);
              showToast(`Triggered ${rel.version_label} (${isMand ? "Mandatory" : "Optional"}) live to all APK users!`, "success");
              await Promise.all([loadReleaseHistory(), loadData()]);
            } catch (err) {
              showToast(err.message, "error");
              btn.disabled = false;
              btn.textContent = "🚀 Trigger Update to All APK Users";
            }
          };
        });
      } else {
        readyEl.innerHTML = "";
      }
    }

    if (!publishedList.length) {
      labelEl.textContent = readyList.length
        ? `${readyList.length} new build(s) waiting for your trigger below.`
        : "No live app updates pushed yet via Walkie-Talkie sync channel.";
      wrapEl.innerHTML = "";
      return;
    }
    const top = publishedList[0];
    labelEl.textContent = `Latest live push: ${top.version_label} • ${top.changes_count} change(s) • ${new Date(Number(top.published_at_ms || Date.now())).toLocaleString("en-IN")}`;
    wrapEl.innerHTML = `
      <div style="font-size:11.5px;color:#8ec5c3;font-weight:700;margin-bottom:6px">Recent Pushed App Updates</div>
      <div style="display:grid;gap:6px">
        ${publishedList.slice(0, 5).map((r) => {
          const mode = r.apk_url ? `APK In-Place (code ${r.apk_version_code || "?"})` : "Live OTA (No Install)";
          const parts = Array.isArray(r.changed_parts) ? r.changed_parts.join(", ") : "";
          const patches = Array.isArray(r.patches) ? r.patches : [];
          const p0 = patches[0];
          const deltaTxt = p0 && p0.patch_size_bytes
            ? ` • ⚡ Delta ${(Number(p0.patch_size_bytes) / 1048576).toFixed(2)} MB (${Math.round(Number(p0.saved_pct || 0))}% saved)`
            : "";
          return `
            <div style="background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12);border-radius:10px;padding:8px 10px;font-size:12px;display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap">
              <div>
                <strong style="color:#fff">${escapeHtml(r.version_label)}</strong>
                <span style="color:#5eead4;font-weight:700;margin-left:6px">${Number(r.changes_count || 1)} change(s)</span>
                <span style="color:#94a3b8;margin-left:6px">• ${escapeHtml(mode)}${escapeHtml(deltaTxt)}</span>
                <div style="color:#cbd5e1;font-size:11.5px;margin-top:2px">${escapeHtml(r.change_summary || parts)}</div>
              </div>
              <div style="color:#8ec5c3;font-size:11px;white-space:nowrap">${new Date(Number(r.published_at_ms || Date.now())).toLocaleString("en-IN")}</div>
            </div>
          `;
        }).join("")}
      </div>
    `;
  } catch (e) {
    labelEl.textContent = `Could not check releases: ${e.message}`;
  }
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
    const matchText = !q || [n.title, n.body, n.targetLabel, n.autoTrigger, n.releaseVersion].some((v) =>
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
          ${n.kind === "UPDATE" ? `<span class="status-pill status-APPROVED" style="margin-left:4px">UPDATE</span>` : ""}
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
        showToast("Notification sent & mirrored to Live Channel!", "success");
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
        message: `Delete "${n.title}" permanently from Firestore and Supabase Live Channel?`,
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

  // Suggest version label
  document.getElementById("ota-version").value = `v2.8-live.${new Date().toISOString().slice(5, 10).replace("-", "")}`;
  document.querySelectorAll("#ota-parts-grid input[type='checkbox']").forEach((c) => {
    c.onchange = updateOtaBadge;
  });
  document.getElementById("ota-summary").oninput = updateOtaBadge;
  updateOtaBadge();

  document.getElementById("resync-supa-btn").onclick = async () => {
    try {
      const n = await resyncNotificationsToSupabase(allNotifications);
      showToast(`Re-synced ${n} SENT notification(s) to Walkie-Talkie Live Channel!`, "success");
    } catch (e) { showToast(e.message, "error"); }
  };

  document.getElementById("ota-form").onsubmit = async (e) => {
    e.preventDefault();
    const versionLabel = document.getElementById("ota-version").value.trim();
    const changedParts = getSelectedParts();
    const changeSummary = document.getElementById("ota-summary").value.trim();
    const apkUrl = document.getElementById("ota-apk-url").value.trim();
    const apkVersionCode = Number(document.getElementById("ota-apk-code").value || 0);
    const mandatory = document.getElementById("ota-mandatory").checked;
    if (!versionLabel) return showToast("Enter a release version label.", "error");
    if (!changedParts.length && !changeSummary) {
      return showToast("Select at least one updated part or describe what changed.", "error");
    }
    const btn = document.getElementById("ota-submit-btn");
    btn.disabled = true;
    btn.textContent = "Implementing…";
    try {
      const res = await implementAppChanges({
        versionLabel,
        changeSummary,
        changedParts,
        apkUrl,
        apkVersionCode,
        mandatory,
      });
      showToast(`Published ${versionLabel} (${res.changesCount} changes) live to all users!`, "success");
      document.getElementById("ota-summary").value = "";
      document.getElementById("ota-apk-url").value = "";
      document.getElementById("ota-apk-code").value = "";
      await Promise.all([loadReleaseHistory(), loadData()]);
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "⚡ Implement Changes & Notify All Users";
    }
  };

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
        showToast("Notification updated & synced.", "success");
      } else {
        await createNotification(payload);
        showToast(
          mode === "INSTANT" ? "Notification sent via Live Channel!" : mode === "SCHEDULED" ? "Notification scheduled!" : "Auto notification rule saved!",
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
  await Promise.all([loadData(), loadReleaseHistory()]);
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
