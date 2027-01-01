import { collection, query, limit, getDocs } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db, requireOwnerSession } from "../auth-guard.js";
import { replySupportTicket, updateTicketStatus } from "../owner-api.js";
import { renderShell, escapeHtml, formatDate, showToast, beginBgSync, endBgSync } from "../layout.js";

renderShell("Support Inbox", sessionStorage.getItem("cb_owner_email") || "Verifying owner…", { skipBadges: true });

let tickets = [];
let selectedId = null;

function renderList() {
  const filter = document.getElementById("ticket-filter").value;
  const rows = tickets.filter((t) => filter === "ALL" || t.status === filter);
  const el = document.getElementById("ticket-list");
  if (!rows.length) {
    el.innerHTML = `<div class="empty-state">No support tickets found.</div>`;
    return;
  }
  el.innerHTML = rows.map((t) => `
    <div class="ticket-item ${t.id === selectedId ? "active" : ""}" data-id="${escapeHtml(t.id)}">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
        <strong style="font-size:13.5px">${escapeHtml(t.subject)}</strong>
        <span class="status-pill status-${escapeHtml(t.status)}">${escapeHtml(t.status)}</span>
      </div>
      <div style="font-size:12px;color:#64748b;margin-top:3px">${escapeHtml(t.userName)} • ${formatDate(t.updatedAt)}</div>
    </div>
  `).join("");
  el.querySelectorAll("[data-id]").forEach((node) => {
    node.onclick = () => selectTicket(node.dataset.id);
  });
}

async function selectTicket(id) {
  selectedId = id;
  renderList();
  const ticket = tickets.find((t) => t.id === id);
  const detailEl = document.getElementById("ticket-detail");
  if (!ticket) return;

  const repliesSnap = await getDocs(collection(db, "supportTickets", id, "replies"));
  const sortedReplies = repliesSnap.docs.map((d) => d.data()).sort((a, b) => (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0));
  const repliesHtml = sortedReplies.map((r) => {
    const isOwner = r.senderRole === "OWNER";
    return `
      <div class="msg-bubble ${isOwner ? "owner" : ""}">
        <div class="meta">${escapeHtml(isOwner ? "CodeBihin Support (Owner)" : r.senderName)} • ${formatDate(r.createdAt)}</div>
        <div>${escapeHtml(r.message)}</div>
      </div>
    `;
  }).join("");

  detailEl.innerHTML = `
    <div class="card-header">
      <div>
        <h2>${escapeHtml(ticket.subject)}</h2>
        <div style="font-size:12px;color:#64748b">${escapeHtml(ticket.userName)} (${escapeHtml(ticket.userEmail)}) • UID: ${escapeHtml(ticket.uid)}</div>
      </div>
      <select id="status-update" style="max-width:160px">
        ${["OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"].map((s) => `<option value="${s}" ${ticket.status === s ? "selected" : ""}>${s}</option>`).join("")}
      </select>
    </div>
    <div class="msg-bubble">
      <div class="meta">${escapeHtml(ticket.userName)} • ${formatDate(ticket.createdAt)}</div>
      <div>${escapeHtml(ticket.message)}</div>
    </div>
    ${repliesHtml}
    <div class="form-field" style="margin-top:16px">
      <label>Reply via Firestore (free, no SMTP/email)</label>
      <textarea id="reply-text" rows="3" placeholder="Write your reply to the user…"></textarea>
    </div>
    <div class="btn-group">
      <button id="send-reply-btn" class="btn btn-primary">Send Reply</button>
    </div>
  `;

  document.getElementById("status-update").onchange = async (e) => {
    try {
      await updateTicketStatus(id, e.target.value);
      ticket.status = e.target.value;
      renderList();
      showToast("Ticket status updated.", "success");
    } catch (err) { showToast(err.message, "error"); }
  };

  document.getElementById("send-reply-btn").onclick = async () => {
    const message = document.getElementById("reply-text").value.trim();
    if (!message) return;
    try {
      const status = document.getElementById("status-update").value;
      await replySupportTicket(id, message, status);
      showToast("Reply sent.", "success");
      await loadTickets();
      await selectTicket(id);
    } catch (err) { showToast(err.message, "error"); }
  };
}

async function loadTickets() {
  const snap = await getDocs(query(collection(db, "supportTickets"), limit(150)));
  tickets = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  tickets.sort((a, b) => (b.updatedAt?.toMillis?.() || 0) - (a.updatedAt?.toMillis?.() || 0));
  renderList();
}

(async () => {
  const user = await requireOwnerSession();
  renderShell("Support Inbox", user.email);
  document.getElementById("ticket-filter").onchange = renderList;
  beginBgSync("Loading tickets…");
  try { await loadTickets(); endBgSync(); }
  catch (e) { endBgSync("Sync error", true); showToast(e.message, "error"); }
})().catch((e) => { endBgSync("Auth error", true); showToast(e.message, "error"); });
