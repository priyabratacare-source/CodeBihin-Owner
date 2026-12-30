import { signOutOwner } from "./auth-guard.js";
import { getDashboardStats } from "./owner-api.js";

const ICONS = {
  dashboard: `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/></svg>`,
  registrations: `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="22" y1="11" x2="16" y2="11"/></svg>`,
  users: `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
  blocks: `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>`,
  restrictions: `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`,
  notifications: `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`,
  chats: `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`,
  support: `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>`,
  security: `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`,
  settings: `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
};

const NAV_ITEMS = [
  { group: "Overview" },
  { href: "dashboard.html", label: "Dashboard", id: "nav-dashboard", icon: ICONS.dashboard },
  { href: "registrations.html", label: "Registration Requests", id: "nav-registrations", icon: ICONS.registrations, badgeKey: "pendingRegistrations" },
  { group: "Users & Safety" },
  { href: "users.html", label: "User Management", id: "nav-users", icon: ICONS.users },
  { href: "blocks.html", label: "Account Block Mgmt", id: "nav-blocks", icon: ICONS.blocks, badgeKey: "blockedAccounts" },
  { href: "restrictions.html", label: "Contact Restrictions", id: "nav-restrictions", icon: ICONS.restrictions },
  { href: "locations.html", label: "Location Tracking", id: "nav-locations", icon: ICONS.dashboard },
  { group: "Messaging & Comms" },
  { href: "chat.html", label: "Web Messaging", id: "nav-web-chat", icon: ICONS.chats },
  { href: "walkie.html", label: "Walkie-Talkie Control", id: "nav-walkie", icon: ICONS.notifications },
  { href: "notifications.html", label: "Notifications Center", id: "nav-notifications", icon: ICONS.notifications, badgeKey: "scheduledNotifications" },
  { href: "chats.html", label: "Chat Management", id: "nav-chats", icon: ICONS.chats },
  { href: "support.html", label: "Support Inbox", id: "nav-support", icon: ICONS.support, badgeKey: "openSupportTickets" },
  { group: "System" },
  { href: "ui-studio.html", label: "Live UI Studio (CB-LUCS)", id: "nav-ui-studio", icon: ICONS.dashboard },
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
  window.__cbToastTimer = setTimeout(() => { el.className = "toast"; }, 3600);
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

function applyBadges(stats) {
  if (!stats) return;
  ["pendingRegistrations", "blockedAccounts", "openSupportTickets", "scheduledNotifications"].forEach((k) => {
    const el = document.getElementById(`badge-${k}`);
    if (el && Number(stats?.[k]) > 0) {
      el.textContent = stats[k];
      el.style.display = "inline-flex";
      if (k === "pendingRegistrations" || k === "scheduledNotifications") el.classList.add("warn");
    }
  });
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
            <div class="brand-name">CodeBihin Owner</div>
            <div class="brand-sub">Admin Control Portal</div>
          </div>
        </div>
        <nav class="sidebar-nav">${navHtml}</nav>
        <div class="sidebar-footer">
          <div class="owner-chip">
            <div class="email" title="${escapeHtml(resolvedEmail)}">${escapeHtml(resolvedEmail)}</div>
            <div class="role">Verified Owner</div>
          </div>
          <button class="btn btn-sm" id="logout-btn">Sign Out</button>
        </div>
      `;
      const logoutBtn = document.getElementById("logout-btn");
      if (logoutBtn) logoutBtn.onclick = () => signOutOwner();
    }

    if (topbar) {
      const initial = (resolvedEmail || "O").charAt(0).toUpperCase();
      const shortName = resolvedEmail.includes("@") ? resolvedEmail.split("@")[0] : resolvedEmail;
      topbar.innerHTML = `
        <div class="topbar-title">
          <button class="menu-btn" id="menu-toggle" aria-label="Menu">☰</button>
          <h1>${escapeHtml(pageTitle)}</h1>
        </div>
        <form class="topbar-search" onsubmit="const q=this.querySelector('input').value.trim(); if(q) location.href='users.html?q='+encodeURIComponent(q); return false;">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#647b82" stroke-width="2.2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          <input type="search" placeholder="Search users, email, phone..." aria-label="Quick search" />
        </form>
        <div class="topbar-actions">
          <a class="icon-circle-btn bolt" href="notifications.html" title="Quick Send Notification">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
          </a>
          <a class="icon-circle-btn" href="support.html" title="Support Inbox">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
          </a>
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
      if (toggleBtn) toggleBtn.onclick = () => sidebar?.classList.toggle("open");
    }

    // Paint cached sidebar badges immediately for zero flicker
    try {
      const cached = JSON.parse(sessionStorage.getItem("cb_owner_badges") || "null");
      applyBadges(cached);
    } catch {}

    // Hydrate live sidebar badge counts in background (non-blocking)
    if (!options.skipBadges) {
      getDashboardStats().then((stats) => {
        try { sessionStorage.setItem("cb_owner_badges", JSON.stringify(stats)); } catch {}
        applyBadges(stats);
      }).catch(() => {});
    }
  } catch (e) {
    console.warn("renderShell fallback:", e);
  }
}
