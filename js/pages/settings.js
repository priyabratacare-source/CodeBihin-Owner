import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db, requireOwnerSession } from "../auth-guard.js";
import { updateSystemSettings } from "../owner-api.js";
import { renderShell, showToast, beginBgSync, endBgSync } from "../layout.js";

renderShell("System Settings", sessionStorage.getItem("cb_owner_email") || "Verifying owner…", { skipBadges: true });

const KEYS = [
  "requireApproval",
  "registrationEnabled",
  "messagingEnabled",
  "maintenanceMode",
  "screenshotProtection",
  "internalLocationTracking",
  "callingEnabled",
  "walkieEnabled",
  "liveLocationEnabled",
  "mediaSharingEnabled",
];

function readFormValues() {
  const keys = ["requireApproval", "registrationEnabled", "messagingEnabled", "maintenanceMode", "screenshotProtection", "internalLocationTracking", "callingEnabled", "walkieEnabled", "liveLocationEnabled", "mediaSharingEnabled"];
  const out = {};
  keys.forEach((k) => {
    const el = document.getElementById(`opt-${k}`);
    if (el) out[k] = el.checked;
  });
  return {
    ...out,
    appNotice: document.getElementById("opt-appNotice").value.trim(),
    maintenanceMessage: document.getElementById("opt-maintenanceMessage").value.trim(),
    contactEmail: document.getElementById("opt-contactEmail")?.value.trim() || "",
    appWebsiteUrl: document.getElementById("opt-appWebsiteUrl")?.value.trim() || "",
    aboutText: document.getElementById("opt-aboutText")?.value.trim() || "",
    privacyPolicyText: document.getElementById("opt-privacyPolicyText")?.value.trim() || "",
  };
}

async function persistSettings(label = "System settings saved.") {
  const btn = document.getElementById("save-settings-btn");
  const statusEl = document.getElementById("settings-status");
  if (btn) btn.disabled = true;
  if (statusEl) { statusEl.style.color = "#647b82"; statusEl.textContent = "Saving…"; }
  try {
    await updateSystemSettings(readFormValues());
    if (statusEl) { statusEl.style.color = "#0d9488"; statusEl.textContent = `✓ Saved live at ${new Date().toLocaleTimeString()}`; }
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
  beginBgSync("Loading settings…");

  const snap = await getDoc(doc(db, "systemSettings", "global"));
  const data = snap.exists() ? snap.data() : {};

  document.getElementById("opt-requireApproval").checked = data.requireApproval !== false;
  document.getElementById("opt-registrationEnabled").checked = data.registrationEnabled !== false;
  document.getElementById("opt-messagingEnabled").checked = data.messagingEnabled !== false;
  document.getElementById("opt-maintenanceMode").checked = data.maintenanceMode === true;
  if (document.getElementById("opt-screenshotProtection")) {
    document.getElementById("opt-screenshotProtection").checked = data.screenshotProtection === true;
  }
  if (document.getElementById("opt-internalLocationTracking")) {
    document.getElementById("opt-internalLocationTracking").checked = data.internalLocationTracking === true;
  }
  document.getElementById("opt-callingEnabled").checked = data.callingEnabled !== false;
  if (document.getElementById("opt-walkieEnabled")) {
    document.getElementById("opt-walkieEnabled").checked = data.walkieEnabled !== false;
  }
  document.getElementById("opt-liveLocationEnabled").checked = data.liveLocationEnabled !== false;
  document.getElementById("opt-mediaSharingEnabled").checked = data.mediaSharingEnabled !== false;
  document.getElementById("opt-appNotice").value = data.appNotice || "";
  document.getElementById("opt-maintenanceMessage").value = data.maintenanceMessage || "";
  if (document.getElementById("opt-contactEmail")) document.getElementById("opt-contactEmail").value = data.contactEmail || "";
  if (document.getElementById("opt-appWebsiteUrl")) document.getElementById("opt-appWebsiteUrl").value = data.appWebsiteUrl || "";
  if (document.getElementById("opt-aboutText")) document.getElementById("opt-aboutText").value = data.aboutText || "";
  if (document.getElementById("opt-privacyPolicyText")) document.getElementById("opt-privacyPolicyText").value = data.privacyPolicyText || "";

  KEYS.forEach((key) => {
    const el = document.getElementById(`opt-${key}`);
    el.onchange = async () => {
      try {
        await persistSettings(`${key} updated live.`);
      } catch {
        el.checked = !el.checked;
      }
    };
  });

  document.getElementById("save-settings-btn").onclick = () => persistSettings("All live app settings saved & logged.");
  endBgSync();
})().catch((e) => { endBgSync("Sync error", true); showToast(e.message, "error"); });
