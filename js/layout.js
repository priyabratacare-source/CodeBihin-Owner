import { signOutOwner } from "./auth-guard.js";
import { getDashboardStats } from "./owner-api.js";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./supabase-config.js";

const SUPA_HEADERS = {
  apikey: SUPABASE_PUBLISHABLE_KEY,
  Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}`,
};

const ICONS = {
  dashboard: `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/></svg>`,
  registrations: `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="22" y1="11" x2="16" y2="11"/></svg>`,
  users: `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
  blocks: `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>`,
  restrictions: `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`,
  locations: `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>`,
  walkie: `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>`,
  notifications: `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`,
  chats: `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`,
  support: `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>`,
  security: `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`,
  settings: `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
  studio: `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>`,
};

const NAV_ITEMS = [
  { group: "Command Overview" },
  { href: "dashboard.html", label: "Control Dashboard", id: "nav-dashboard", icon: ICONS.dashboard },
  { href: "walkie.html", label: "Walkie-Talkie Control", id: "nav-walkie", icon: ICONS.walkie, badgeKey: "walkieLive" },
  { href: "locations.html", label: "Location Tracking", id: "nav-locations", icon: ICONS.locations },
  { group: "Users & Safety" },
  { href: "registrations.html", label: "Registration Requests", id: "nav-registrations", icon: ICONS.registrations, badgeKey: "pendingRegistrations" },
  { href: "users.html", label: "User Management", id: "nav-users", icon: ICONS.users },
  { href: "blocks.html", label: "Account Block Mgmt", id: "nav-blocks", icon: ICONS.blocks, badgeKey: "blockedAccounts" },
  { href: "restrictions.html", label: "Contact Restrictions", id: "nav-restrictions", icon: ICONS.restrictions },
  { group: "Messaging & Comms" },
  { href: "chat.html", label: "Web Messaging", id: "nav-web-chat", icon: ICONS.chats },
  { href: "notifications.html", label: "Notifications Center", id: "nav-notifications", icon: ICONS.notifications, badgeKey: "scheduledNotifications" },
  { href: "chats.html", label: "Chat Management", id: "nav-chats", icon: ICONS.chats },
  { href: "support.html", label: "Support Inbox", id: "nav-support", icon: ICONS.support, badgeKey: "openSupportTickets" },
  { group: "System" },
  { href: "ui-studio.html", label: "Live UI Studio (CB-LUCS)", id: "nav-ui-studio", icon: ICONS.studio },
  { href: "ui-builder.html", label: "Dynamic Builder (CB-DIB)", id: "nav-ui-builder", icon: ICONS.settings },
  { href: "security.html", label: "Security & Audit Logs", id: "nav-security", icon: ICONS.security },
  { href: "settings.html", label: "System Settings", id: "nav-settings", icon: ICONS.settings },
];

export function escapeHtml(str) {
  return String(str ?? "").replace(/[&<>"']/g, (ch) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]
  ));
}

export function formatDate(value) {
  if (!value) return "—";
  const date = typeof value.toDate === "function"
    ? value.toDate()
    : value.seconds
      ? new Date(value.seconds * 1000)
      : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}

export function showToast(message, type = "") {
  let el = document.getElementById("cb-toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "cb-toast";
    el.className = "toast";
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.className = `toast show ${type}`;
  clearTimeout(window.__cbToastTimer);
  window.__cbToastTimer = setTimeout(() => { el.className = "toast"; }, 3800);
}

export function confirmDialog({ title, message, confirmLabel = "Confirm", danger = false, askReason = false, reasonPlaceholder = "Enter reason..." }) {
  return new Promise((resolve) => {
    let backdrop = document.getElementById("cb-confirm-modal");
    if (!backdrop) {
      backdrop = document.createElement("div");
      backdrop.id = "cb-confirm-modal";
      backdrop.className = "modal-backdrop";
      document.body.appendChild(backdrop);
    }
    backdrop.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true">
        <h3>${escapeHtml(title)}</h3>
        <p style="color:#64748b;margin:6px 0 12px">${escapeHtml(message)}</p>
        ${askReason ? `<div class="form-field"><label>Reason</label><input id="cb-modal-reason" class="input" placeholder="${escapeHtml(reasonPlaceholder)}" /></div>` : ""}
        <div class="modal-actions">
          <button class="btn" id="cb-modal-cancel">Cancel</button>
          <button class="btn ${danger ? "btn-danger" : "btn-primary"}" id="cb-modal-ok">${escapeHtml(confirmLabel)}</button>
        </div>
      </div>
    `;
    backdrop.classList.add("open");
    const close = (val) => { backdrop.classList.remove("open"); resolve(val); };
    backdrop.querySelector("#cb-modal-cancel").onclick = () => close(null);
    backdrop.querySelector("#cb-modal-ok").onclick = () => {
      const reason = askReason ? backdrop.querySelector("#cb-modal-reason").value.trim() : "";
      close({ confirmed: true, reason });
    };
  });
}

function fmtBadge(n) {
  const num = Math.max(0, Number(n) || 0);
  return num > 99 ? "99+" : String(num);
}

const __cbBaseTitle = document.title;
let __cbAlertTimer = null;
let __cbLastStats = null;
let __cbLiveSpeakers = [];
let __cbUnreadItems = [];

function loadAlertState() {
  try {
    __cbUnreadItems = JSON.parse(sessionStorage.getItem("cb_ctrl_alerts_v1") || "[]");
    if (!Array.isArray(__cbUnreadItems)) __cbUnreadItems = [];
  } catch {
    __cbUnreadItems = [];
  }
}

function saveAlertState() {
  try {
    sessionStorage.setItem("cb_ctrl_alerts_v1", JSON.stringify(__cbUnreadItems.slice(0, 40)));
  } catch {}
}

function pushCtrlAlert(item) {
  if (__cbUnreadItems.some((x) => x.id === item.id)) return false;
  __cbUnreadItems.unshift({ ...item, unread: true, ts: item.ts || Date.now() });
  __cbUnreadItems = __cbUnreadItems.slice(0, 40);
  saveAlertState();
  return true;
}

let __cbReadyReleases = [];

function paintAlertUi() {
  const unreadWalkie = __cbUnreadItems.filter((x) => x.unread).length;
  const statsPending = Number(__cbLastStats?.pendingRegistrations || 0) + Number(__cbLastStats?.openSupportTickets || 0);
  const readyCount = __cbReadyReleases.length;
  const totalCount = unreadWalkie + statsPending + readyCount;
  const isLive = __cbLiveSpeakers.length > 0;

  // Update browser tab title subtly for Control Room awareness
  if (isLive) {
    document.title = `🔴 LIVE — ${__cbBaseTitle}`;
  } else if (totalCount > 0) {
    document.title = `(${fmtBadge(totalCount)}) ${__cbBaseTitle}`;
  } else {
    document.title = __cbBaseTitle;
  }

  // Topbar Bell Icon badge (1, 2 ... 99+) & RED pulse when speaking live
  const bellBtn = document.getElementById("topbar-notif-btn");
  const bellBadge = document.getElementById("topbar-notif-badge");
  if (bellBtn) bellBtn.classList.toggle("speaking-alert", isLive);
  if (bellBadge) {
    if (isLive && totalCount === 0) {
      bellBadge.textContent = "LIVE";
      bellBadge.classList.add("show");
    } else if (totalCount > 0) {
      bellBadge.textContent = fmtBadge(totalCount);
      bellBadge.classList.add("show");
    } else {
      bellBadge.classList.remove("show");
    }
  }

  // Topbar Control Room live pill (click opens walkie.html)
  const pill = document.getElementById("topbar-ctrl-pill");
  if (pill) {
    if (isLive) {
      const sp = __cbLiveSpeakers[0];
      const extra = __cbLiveSpeakers.length > 1 ? ` +${__cbLiveSpeakers.length - 1}` : "";
      pill.className = "cb-ctrl-pill live";
      pill.innerHTML = `<span class="cb-dot"></span><span>LIVE: ${escapeHtml(sp.display_name || "User")}${extra} speaking</span>`;
    } else {
      pill.className = "cb-ctrl-pill";
      pill.innerHTML = `<span class="cb-dot"></span><span>CONTROL ROOM • STANDBY</span>`;
    }
  }

  // Sidebar Walkie-Talkie badge
  const wkBadge = document.getElementById("badge-walkieLive");
  if (wkBadge) {
    if (isLive) {
      wkBadge.textContent = "LIVE";
      wkBadge.style.display = "inline-flex";
      wkBadge.className = "badge red-pulse";
    } else if (unreadWalkie > 0) {
      wkBadge.textContent = fmtBadge(unreadWalkie);
      wkBadge.style.display = "inline-flex";
      wkBadge.className = "badge warn";
    } else {
      wkBadge.style.display = "none";
    }
  }

  // Render notification drawer body
  const drawerBody = document.getElementById("cb-notif-drawer-body");
  if (drawerBody) {
    const parts = [];
    __cbLiveSpeakers.forEach((sp) => {
      parts.push(
        `<a class="notif-item live" href="walkie.html"><strong>🔴 SPEAKING NOW: ${escapeHtml(sp.display_name || sp.user_id)}</strong><div>Target: ${escapeHtml(sp.target_uid || "OWNER")} • Click to listen live →</div></a>`
      );
    });
    __cbReadyReleases.forEach((rel) => {
      parts.push(
        `<a class="notif-item" href="notifications.html" style="border-left:3px solid #eab308;background:#fefce8"><strong>🆕 New APK Ready: ${escapeHtml(rel.version_label)} (Build ${Number(rel.apk_version_code || 0)})</strong><div style="color:#64748b">Click to open Notifications &amp; Trigger Update to users →</div></a>`
      );
    });
    __cbUnreadItems.slice(0, 18).forEach((it) => {
      parts.push(
        `<a class="notif-item" href="${escapeHtml(it.href || "walkie.html")}" data-alert-id="${escapeHtml(it.id)}"><strong>${it.unread ? "● " : ""}${escapeHtml(it.title)}</strong><div style="color:#64748b;margin-top:2px">${escapeHtml(it.body)} • ${new Date(it.ts).toLocaleTimeString()}</div></a>`
      );
    });
    if (Number(__cbLastStats?.pendingRegistrations || 0) > 0) {
      parts.push(
        `<a class="notif-item" href="registrations.html"><strong>${fmtBadge(__cbLastStats.pendingRegistrations)} Pending Registration(s)</strong><div style="color:#64748b">Click to approve or reject</div></a>`
      );
    }
    if (Number(__cbLastStats?.openSupportTickets || 0) > 0) {
      parts.push(
        `<a class="notif-item" href="support.html"><strong>${fmtBadge(__cbLastStats.openSupportTickets)} Open Support Ticket(s)</strong><div style="color:#64748b">Click to open Support Inbox</div></a>`
      );
    }
    drawerBody.innerHTML = parts.length
      ? parts.join("")
      : `<div style="padding:18px;text-align:center;color:#64748b;font-size:12px">All quiet in Control Room. No unread alerts.</div>`;
    drawerBody.querySelectorAll("[data-alert-id]").forEach((node) => {
      node.addEventListener("click", () => {
        const id = node.dataset.alertId;
        __cbUnreadItems = __cbUnreadItems.map((x) => (x.id === id ? { ...x, unread: false } : x));
        saveAlertState();
      });
    });
  }
}

async function pollControlRoomSignals() {
  try {
    const [stRes, clRes, relRes] = await Promise.all([
      fetch(`${SUPABASE_URL}/rest/v1/walkie_status?order=updated_at_ms.desc&limit=25`, { headers: SUPA_HEADERS })
        .then((r) => (r.ok ? r.json() : []))
        .catch(() => []),
      fetch(`${SUPABASE_URL}/rest/v1/walkie_clips?order=created_at_ms.desc&limit=15`, { headers: SUPA_HEADERS })
        .then((r) => (r.ok ? r.json() : []))
        .catch(() => []),
      fetch(`${SUPABASE_URL}/rest/v1/app_releases?status=eq.READY&order=release_seq.desc&limit=5`, { headers: SUPA_HEADERS })
        .then((r) => (r.ok ? r.json() : []))
        .catch(() => []),
    ]);

    __cbReadyReleases = Array.isArray(relRes) ? relRes : [];
    const now = Date.now();
    __cbLiveSpeakers = Array.isArray(stRes)
      ? stRes.filter((s) => s.is_speaking && (now - Number(s.updated_at_ms || 0)) < 16000)
      : [];

    const seenClipsKey = "cb_ctrl_seen_clips_v1";
    const seenPingsKey = "cb_ctrl_last_ping_ms_v1";
    const primed = sessionStorage.getItem("cb_ctrl_primed") === "1";
    let seenClips = new Set();
    try { seenClips = new Set(JSON.parse(sessionStorage.getItem(seenClipsKey) || "[]")); } catch {}
    let lastPingMs = Number(sessionStorage.getItem(seenPingsKey) || 0);

    if (!primed) {
      if (Array.isArray(clRes)) clRes.forEach((c) => seenClips.add(c.id));
      lastPingMs = now;
      try { sessionStorage.setItem("cb_ctrl_primed", "1"); } catch {}
    } else {
      if (Array.isArray(clRes)) {
        clRes.forEach((c) => {
          if (!seenClips.has(c.id) && c.sender_role !== "OWNER") {
            const added = pushCtrlAlert({
              id: `clip_${c.id}`,
              title: `🎙️ Walkie Voice: ${c.sender_name || "User"}`,
              body: `To ${c.target_name || c.target_uid} (${Math.max(1, Math.round((c.duration_ms || 1000) / 1000))}s)`,
              href: "walkie.html",
              ts: Number(c.created_at_ms || now),
            });
            if (added) showToast(`🎙️ ${c.sender_name || "User"} sent a live Walkie-Talkie voice!`, "success");
          }
          seenClips.add(c.id);
        });
      }
      if (Array.isArray(stRes)) {
        stRes.forEach((s) => {
          const pMs = Number(s.ping_at_ms || 0);
          if (s.role !== "OWNER" && (s.ping_target_uid === "OWNER" || s.ping_target_uid === "ALL") && pMs > lastPingMs) {
            const added = pushCtrlAlert({
              id: `ping_${s.user_id}_${pMs}`,
              title: `🔔 Connect Request: ${s.display_name || "User"}`,
              body: "User is trying to connect on Walkie-Talkie",
              href: "walkie.html",
              ts: pMs,
            });
            if (added) showToast(`🔔 ${s.display_name || "User"} is trying to connect!`, "success");
            lastPingMs = pMs;
          }
        });
      }
    }

    try {
      sessionStorage.setItem(seenClipsKey, JSON.stringify([...seenClips].slice(-120)));
      sessionStorage.setItem(seenPingsKey, String(lastPingMs));
    } catch {}
    paintAlertUi();
  } catch {}
}

function startControlRoomWatcher() {
  loadAlertState();
  if (__cbAlertTimer) {
    paintAlertUi();
    return;
  }
  pollControlRoomSignals();
  __cbAlertTimer = setInterval(pollControlRoomSignals, 3000);
}

let __cbSyncActiveCount = 0;

export function beginBgSync(label = "Syncing in background…") {
  __cbSyncActiveCount++;
  const bar = document.getElementById("cb-sync-bar");
  const pill = document.getElementById("topbar-sync-pill");
  if (bar) bar.classList.add("active");
  if (pill) {
    pill.className = "cb-sync-pill syncing";
    pill.innerHTML = `<span class="s-spin"></span><span>${escapeHtml(label)}</span>`;
  }
}

export function endBgSync(label = "", isError = false) {
  __cbSyncActiveCount = Math.max(0, __cbSyncActiveCount - 1);
  if (__cbSyncActiveCount > 0 && !isError) return;
  const bar = document.getElementById("cb-sync-bar");
  const pill = document.getElementById("topbar-sync-pill");
  if (bar) bar.classList.remove("active");
  if (pill) {
    const timeStr = new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
    pill.className = isError ? "cb-sync-pill err" : "cb-sync-pill ok";
    pill.innerHTML = isError
      ? `<span>⚠ ${escapeHtml(label || "Sync issue")}</span>`
      : `<span>✓ ${escapeHtml(label || `Synced ${timeStr}`)}</span>`;
  }
}

function applyBadges(stats) {
  if (!stats) return;
  __cbLastStats = stats;
  ["pendingRegistrations", "blockedAccounts", "openSupportTickets", "scheduledNotifications"].forEach((k) => {
    const el = document.getElementById(`badge-${k}`);
    if (!el) return;
    const count = Number(stats?.[k]) || 0;
    if (count > 0) {
      el.textContent = fmtBadge(count);
      el.style.display = "inline-flex";
      el.classList.toggle("warn", k === "pendingRegistrations" || k === "scheduledNotifications");
    } else {
      el.style.display = "none";
    }
  });
  paintAlertUi();
}

export function renderShell(pageTitle, ownerEmail, options = {}) {
  try {
    const resolvedEmail = ownerEmail || sessionStorage.getItem("cb_owner_email") || "Verified Owner";
    if (ownerEmail && ownerEmail.includes("@")) {
      try { sessionStorage.setItem("cb_owner_email", ownerEmail); } catch {}
    }

    const path = window.location.pathname.split("/").pop() || "dashboard.html";
    const sidebar = document.getElementById("sidebar");
    const topbar = document.getElementById("topbar");

    if (!document.getElementById("cb-sync-bar")) {
      const syncBar = document.createElement("div");
      syncBar.id = "cb-sync-bar";
      syncBar.className = "cb-sync-bar";
      document.body.appendChild(syncBar);
    }

    let sbBackdrop = document.getElementById("cb-sidebar-backdrop");
    if (!sbBackdrop && sidebar) {
      sbBackdrop = document.createElement("div");
      sbBackdrop.id = "cb-sidebar-backdrop";
      sbBackdrop.className = "cb-sidebar-backdrop";
      sbBackdrop.onclick = () => {
        sidebar.classList.remove("open");
        sbBackdrop.classList.remove("open");
      };
      document.body.appendChild(sbBackdrop);
    }

    if (sidebar) {
      const navHtml = NAV_ITEMS.map((item) => {
        if (item.group) return `<div class="nav-section">${escapeHtml(item.group)}</div>`;
        const active = path === item.href ? "active" : "";
        const badge = item.badgeKey ? `<span class="badge" id="badge-${item.badgeKey}" style="display:none">0</span>` : "";
        return `<a href="${item.href}" class="nav-link ${active}"><span class="nav-label">${item.icon || ""}<span>${escapeHtml(item.label)}</span></span>${badge}</a>`;
      }).join("");

      sidebar.innerHTML = `
        <div class="sidebar-brand">
          <img src="assets/logo.svg" alt="CodeBihin" />
          <div>
            <div class="brand-name">CodeBihin Control Room</div>
            <div class="brand-sub">Command &amp; Monitoring Hub</div>
          </div>
        </div>
        <nav class="sidebar-nav">${navHtml}</nav>
        <div class="sidebar-footer">
          <div class="owner-chip">
            <div class="email" title="${escapeHtml(resolvedEmail)}">${escapeHtml(resolvedEmail)}</div>
            <div class="role">${resolvedEmail.includes("@") ? "Verified Owner" : "Checking session…"}</div>
          </div>
          <button class="btn btn-sm" id="logout-btn">Sign Out</button>
        </div>
      `;
      const logoutBtn = document.getElementById("logout-btn");
      if (logoutBtn) logoutBtn.onclick = () => signOutOwner();
      sidebar.querySelectorAll("a.nav-link").forEach((a) => {
        a.addEventListener("click", () => {
          sidebar.classList.remove("open");
          sbBackdrop?.classList.remove("open");
        });
      });
    }

    if (topbar) {
      const initial = (resolvedEmail || "O").charAt(0).toUpperCase();
      const shortName = resolvedEmail.includes("@") ? resolvedEmail.split("@")[0] : resolvedEmail;
      topbar.innerHTML = `
        <div class="topbar-title">
          <button class="menu-btn" id="menu-toggle" aria-label="Open menu">☰</button>
          <h1>${escapeHtml(pageTitle)}</h1>
          <span id="topbar-sync-pill" class="cb-sync-pill ${options.skipBadges ? "syncing" : "ok"}">
            ${options.skipBadges ? `<span class="s-spin"></span><span>Loading…</span>` : `<span>✓ Ready</span>`}
          </span>
        </div>
        <form class="topbar-search" onsubmit="const q=this.querySelector('input').value.trim(); if(q) location.href='users.html?q='+encodeURIComponent(q); return false;">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#647b82" stroke-width="2.2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          <input type="search" placeholder="Search users, email, phone..." aria-label="Quick search" />
        </form>
        <div class="topbar-actions">
          <a href="walkie.html" id="topbar-ctrl-pill" class="cb-ctrl-pill" title="Open Walkie-Talkie Control Room">
            <span class="cb-dot"></span><span>CONTROL ROOM • STANDBY</span>
          </a>
          <a class="icon-circle-btn bolt" href="notifications.html" title="Quick Send Notification">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
          </a>
          <button type="button" class="icon-circle-btn has-pos" id="topbar-notif-btn" title="Live Control Room Alerts">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
            <span class="notif-badge-num" id="topbar-notif-badge">0</span>
          </button>
          <div class="topbar-owner">
            <div class="topbar-owner-text">
              <div class="name">${escapeHtml(shortName)}</div>
              <div class="role">Owner</div>
            </div>
            <div class="topbar-avatar">${escapeHtml(initial)}</div>
          </div>
        </div>
      `;
      const toggleBtn = document.getElementById("menu-toggle");
      if (toggleBtn) {
        toggleBtn.onclick = () => {
          const isOpen = sidebar?.classList.toggle("open");
          sbBackdrop?.classList.toggle("open", Boolean(isOpen));
        };
      }

      // Mount notification drawer once
      let drawer = document.getElementById("cb-notif-drawer");
      if (!drawer) {
        drawer = document.createElement("div");
        drawer.id = "cb-notif-drawer";
        drawer.className = "notif-drawer";
        drawer.innerHTML = `
          <div class="notif-drawer-head">
            <span>Control Room Live Alerts</span>
            <div style="display:flex;gap:8px;align-items:center">
              <a href="walkie.html" style="background:rgba(25,181,175,0.28);color:#ccfbf1;font-size:11px;font-weight:700;padding:4px 8px;border-radius:8px;text-decoration:none">Walkie</a>
              <button type="button" id="cb-notif-mark-read" style="background:rgba(255,255,255,0.16);border:none;color:#fff;font-size:11px;font-weight:700;padding:4px 8px;border-radius:8px;cursor:pointer">Mark Read</button>
              <button type="button" id="cb-notif-close" style="background:transparent;border:none;color:#fff;font-size:16px;cursor:pointer">✕</button>
            </div>
          </div>
          <div class="notif-drawer-body" id="cb-notif-drawer-body"></div>
        `;
        document.body.appendChild(drawer);
        document.getElementById("cb-notif-close").onclick = () => drawer.classList.remove("open");
        document.getElementById("cb-notif-mark-read").onclick = () => {
          __cbUnreadItems = __cbUnreadItems.map((x) => ({ ...x, unread: false }));
          saveAlertState();
          paintAlertUi();
        };
      }
      const notifBtn = document.getElementById("topbar-notif-btn");
      if (notifBtn) {
        notifBtn.onclick = (e) => {
          e.stopPropagation();
          drawer.classList.toggle("open");
          paintAlertUi();
        };
      }
      if (!window.__cbDrawerBound) {
        window.__cbDrawerBound = true;
        document.addEventListener("click", (e) => {
          const d = document.getElementById("cb-notif-drawer");
          if (d && !d.contains(e.target) && !e.target.closest("#topbar-notif-btn")) {
            d.classList.remove("open");
          }
        });
      }
    }

    // Paint cached sidebar badges immediately for zero flicker
    try {
      const cached = JSON.parse(sessionStorage.getItem("cb_owner_badges") || "null");
      applyBadges(cached);
    } catch {}

    startControlRoomWatcher();

    // Hydrate live sidebar badge counts in background (non-blocking)
    if (!options.skipBadges) {
      beginBgSync("Syncing live data…");
      getDashboardStats().then((stats) => {
        try { sessionStorage.setItem("cb_owner_badges", JSON.stringify(stats)); } catch {}
        applyBadges(stats);
        endBgSync();
      }).catch(() => {
        endBgSync("Sync partial", true);
      });
    }
  } catch (e) {
    console.warn("renderShell fallback:", e);
  }
}
