import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db, requireOwnerSession } from "../auth-guard.js";
import { updateSystemSettings } from "../owner-api.js";
import { renderShell, showToast } from "../layout.js";

const KEYS = ["requireApproval", "registrationEnabled", "messagingEnabled", "maintenanceMode"];

function readFormValues() {
  return {
    requireApproval: document.getElementById("opt-requireApproval").checked,
    registrationEnabled: document.getElementById("opt-registrationEnabled").checked,
    messagingEnabled: document.getElementById("opt-messagingEnabled").checked,
    maintenanceMode: document.getElementById("opt-maintenanceMode").checked,
  };
}

async function persistSettings(label = "System settings saved.") {
  const btn = document.getElementById("save-settings-btn");
  const statusEl = document.getElementById("settings-status");
  if (btn) btn.disabled = true;
  if (statusEl) { statusEl.style.color = "#64748b"; statusEl.textContent = "Saving…"; }
  try {
    await updateSystemSettings(readFormValues());
    if (statusEl) { statusEl.style.color = "#059669"; statusEl.textContent = `✓ Saved instantly at ${new Date().toLocaleTimeString()}`; }
    showToast(label, "success");
  } catch (e) {
    if (statusEl) { statusEl.style.color = "#dc2626"; statusEl.textContent = `Error: ${e.message}`; }
    showToast(e.message || "Failed to update settings.", "error");
    throw e;
  } finally {
    if (btn) btn.disabled = false;
  }
}

(async () => {
  const user = await requireOwnerSession();
  renderShell("System Settings", user.email);

  const snap = await getDoc(doc(db, "systemSettings", "global"));
  const data = snap.exists() ? snap.data() : {
    requireApproval: true,
    registrationEnabled: true,
    messagingEnabled: true,
    maintenanceMode: false,
  };

  document.getElementById("opt-requireApproval").checked = data.requireApproval !== false;
  document.getElementById("opt-registrationEnabled").checked = data.registrationEnabled !== false;
  document.getElementById("opt-messagingEnabled").checked = data.messagingEnabled !== false;
  document.getElementById("opt-maintenanceMode").checked = data.maintenanceMode === true;

  // Instant save whenever any toggle is flipped
  KEYS.forEach((key) => {
    const el = document.getElementById(`opt-${key}`);
    el.onchange = async () => {
      try {
        await persistSettings(`${key} updated instantly.`);
      } catch {
        // Revert visual toggle if write failed
        el.checked = !el.checked;
      }
    };
  });

  document.getElementById("save-settings-btn").onclick = () => persistSettings("All system settings saved & logged with IP.");
})().catch((e) => showToast(e.message, "error"));
