import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db, requireOwnerSession } from "../auth-guard.js";
import { updateSystemSettings } from "../owner-api.js";
import { renderShell, showToast } from "../layout.js";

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

  document.getElementById("save-settings-btn").onclick = async () => {
    const payload = {
      requireApproval: document.getElementById("opt-requireApproval").checked,
      registrationEnabled: document.getElementById("opt-registrationEnabled").checked,
      messagingEnabled: document.getElementById("opt-messagingEnabled").checked,
      maintenanceMode: document.getElementById("opt-maintenanceMode").checked,
    };
    try {
      await updateSystemSettings(payload);
      showToast("System settings updated and logged with IP.", "success");
    } catch (e) { showToast(e.message, "error"); }
  };
})().catch((e) => showToast(e.message, "error"));
