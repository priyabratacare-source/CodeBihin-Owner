import { signOutOwner } from "./auth-guard.js";
import { getDashboardStats } from "./owner-api.js";

const NAV_ITEMS = [
  { group: "Overview" },
  { href: "dashboard.html", label: "Dashboard", id: "nav-dashboard" },
  { href: "registrations.html", label: "Registration Requests", id: "nav-registrations", badgeKey: "pendingRegistrations" },
  { group: "Users & Safety" },
  { href: "users.html", label: "User Management", id: "nav-users" },
  { href: "blocks.html", label: "Account Block Mgmt", id: "nav-blocks", badgeKey: "blockedAccounts" },
  { href: "restrictions.html", label: "Contact Restrictions", id: "nav-restrictions" },
  { group: "Messaging & Comms" },
  { href: "notifications.html", label: "Notifications Center", id: "nav-notifications", badgeKey: "scheduledNotifications" },
  { href: "chats.html", label: "Chat Management", id: "nav-chats" },
  { href: "support.html", label: "Support Inbox", id: "nav-support", badgeKey: "openSupportTickets" },
  { group: "System" },
  { href: "security.html", label: "Security & Audit Logs", id: "nav-security" },
  { href: "settings.html", label: "System Settings", id: "nav-settings" },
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

export function renderShell(pageTitle, ownerEmail) {
  const path = window.location.pathname.split("/").pop() || "dashboard.html";
  const sidebar = document.getElementById("sidebar");
  const topbar = document.getElementById("topbar");

  if (sidebar) {
    const navHtml = NAV_ITEMS.map((item) => {
      if (item.group) return `<div class="nav-section">${escapeHtml(item.group)}</div>`;
      const active = path === item.href ? "active" : "";
      const badge = item.badgeKey ? `<span class="badge" id="badge-${item.badgeKey}" style="display:none">0</span>` : "";
      return `<a href="${item.href}" class="nav-link ${active}"><span>${escapeHtml(item.label)}</span>${badge}</a>`;
    }).join("");

    sidebar.innerHTML = `
      <div class="sidebar-brand">
        <img src="assets/logo.svg" alt="CodeBihin" />
        <div>
          <div class="brand-name">CodeBihin Owner</div>
          <div class="brand-sub">Free Spark Mode</div>
        </div>
      </div>
      <nav class="sidebar-nav">${navHtml}</nav>
      <div class="sidebar-footer">
        <div class="owner-chip">
          <div class="email" title="${escapeHtml(ownerEmail)}">${escapeHtml(ownerEmail)}</div>
          <div class="role">Verified Owner</div>
        </div>
        <button class="btn btn-sm" id="logout-btn">Sign Out</button>
      </div>
    `;
    document.getElementById("logout-btn").onclick = () => signOutOwner();
  }

  if (topbar) {
    topbar.innerHTML = `
      <div class="topbar-title">
        <button class="menu-btn" id="menu-toggle" aria-label="Menu">☰</button>
        <h1>${escapeHtml(pageTitle)}</h1>
      </div>
      <div class="btn-group">
        <a class="btn btn-primary btn-sm" href="notifications.html">+ Send Notification</a>
        <a class="btn btn-sm" href="settings.html">Settings</a>
      </div>
    `;
    document.getElementById("menu-toggle").onclick = () => sidebar?.classList.toggle("open");
  }

  // Hydrate live sidebar badge counts directly from Firestore (free!)
  getDashboardStats().then((stats) => {
    ["pendingRegistrations", "blockedAccounts", "openSupportTickets", "scheduledNotifications"].forEach((k) => {
      const el = document.getElementById(`badge-${k}`);
      if (el && Number(stats?.[k]) > 0) {
        el.textContent = stats[k];
        el.style.display = "inline-flex";
        if (k === "pendingRegistrations" || k === "scheduledNotifications") el.classList.add("warn");
      }
    });
  }).catch(() => {});
}
