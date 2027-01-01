import { collection, query, limit, getDocs } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db, requireOwnerSession } from "../auth-guard.js";
import { clearConversation, deleteConversation } from "../owner-api.js";
import { renderShell, escapeHtml, formatDate, showToast, confirmDialog, beginBgSync, endBgSync } from "../layout.js";

renderShell("Chat Management", sessionStorage.getItem("cb_owner_email") || "Verifying owner…", { skipBadges: true });

async function loadData() {
  const snap = await getDocs(query(collection(db, "conversations"), limit(150)));
  const tbody = document.getElementById("chats-tbody");
  if (snap.empty) {
    tbody.innerHTML = `<tr><td colspan="5" class="empty-state">No conversations found.</td></tr>`;
    return;
  }

  const docs = snap.docs.sort((a, b) => (b.data().updatedAt?.toMillis?.() || 0) - (a.data().updatedAt?.toMillis?.() || 0));
  tbody.innerHTML = docs.map((d) => {
    const c = d.data();
    const names = (c.participants || []).map((uid) => c.participantInfo?.[uid]?.displayName || uid).join(" ↔ ");
    return `
      <tr>
        <td><code>${escapeHtml(d.id)}</code></td>
        <td>${escapeHtml(names)}</td>
        <td>${c.hasMessages ? "Yes" : "Empty"}</td>
        <td>${formatDate(c.updatedAt)}</td>
        <td>
          <div class="btn-group">
            <button class="btn btn-sm" data-clear="${escapeHtml(d.id)}">Clear Chat</button>
            <button class="btn btn-danger btn-sm" data-del="${escapeHtml(d.id)}">Delete</button>
          </div>
        </td>
      </tr>
    `;
  }).join("");

  tbody.querySelectorAll("[data-clear]").forEach((btn) => {
    btn.onclick = async () => {
      const res = await confirmDialog({ title: "Clear Server-Side Chat", message: "Deletes all messages in this conversation.", confirmLabel: "Clear Chat", danger: true, askReason: true });
      if (!res) return;
      try { await clearConversation(btn.dataset.clear, res.reason); showToast("Chat cleared.", "success"); loadData(); }
      catch (e) { showToast(e.message, "error"); }
    };
  });
  tbody.querySelectorAll("[data-del]").forEach((btn) => {
    btn.onclick = async () => {
      const res = await confirmDialog({ title: "Delete Conversation", message: "Permanently deletes this conversation and its messages.", confirmLabel: "Delete", danger: true, askReason: true });
      if (!res) return;
      try { await deleteConversation(btn.dataset.del, res.reason); showToast("Conversation deleted.", "success"); loadData(); }
      catch (e) { showToast(e.message, "error"); }
    };
  });
}

(async () => {
  const user = await requireOwnerSession();
  renderShell("Chat Management", user.email);
  beginBgSync("Loading chats…");
  try { await loadData(); endBgSync(); }
  catch (e) { endBgSync("Sync error", true); showToast(e.message, "error"); }
})().catch((e) => { endBgSync("Auth error", true); showToast(e.message, "error"); });
