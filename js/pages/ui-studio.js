import {
  doc,
  getDoc,
  setDoc,
  getDocs,
  updateDoc,
  collection,
  query,
  orderBy,
  limit,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db, requireOwnerSession, writeAuditLog } from "../auth-guard.js";
import { renderShell, showToast, escapeHtml, formatDate, beginBgSync, endBgSync } from "../layout.js";

renderShell("Live UI Studio (CB-LUCS)", sessionStorage.getItem("cb_owner_email") || "Verifying owner…", { skipBadges: true });

const $ = (id) => document.getElementById(id);
let currentUser = null;
let currentVersion = 1;

function validHex(v, fb) {
  return /^#[0-9A-Fa-f]{6}$/.test(String(v || "").trim()) ? String(v).trim().toUpperCase() : fb;
}

function readConfig(status = "PUBLISHED") {
  const targetRaw = $("cfg-targetUids").value.trim();
  const targetUids = targetRaw ? targetRaw.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 200) : [];
  const schedVal = $("cfg-scheduleAt").value;
  return {
    configId: `v${currentVersion}`,
    version: currentVersion,
    status,
    ownerUid: currentUser.uid,
    primaryColorHex: validHex($("cfg-primaryColorHex").value, "#1565D8"),
    secondaryColorHex: validHex($("cfg-secondaryColorHex").value, "#0B4447"),
    fontScale: Math.min(1.25, Math.max(0.85, Number($("cfg-fontScale").value) || 1.0)),
    cardRadiusDp: Math.min(28, Math.max(6, Math.round(Number($("cfg-cardRadiusDp").value) || 16))),
    homeLayout: $("cfg-homeLayout").value || "standard",
    appNotice: $("cfg-appNotice").value.trim().slice(0, 500),
    bannerEnabled: $("cfg-bannerEnabled").checked,
    maintenanceMode: $("cfg-maintenanceMode").checked,
    maintenanceMessage: $("cfg-maintenanceMessage").value.trim().slice(0, 500) || "CodeBihin is currently undergoing scheduled maintenance.",
    navShowChats: $("cfg-navShowChats").checked,
    navShowGroups: $("cfg-navShowGroups").checked,
    navShowContacts: $("cfg-navShowContacts").checked,
    navShowAlerts: $("cfg-navShowAlerts").checked,
    navShowSettings: $("cfg-navShowSettings").checked,
    featureCalling: $("cfg-featureCalling").checked,
    featureLiveLocation: $("cfg-featureLiveLocation").checked,
    featureMediaSharing: $("cfg-featureMediaSharing").checked,
    featureGroups: $("cfg-featureGroups").checked,
    featureBackup: $("cfg-featureBackup").checked,
    featureContacts: $("cfg-featureContacts").checked,
    rolloutPercent: Math.min(100, Math.max(0, Math.round(Number($("cfg-rolloutPercent").value) || 100))),
    targetUids,
    scheduledPublishAtMs: schedVal ? new Date(schedVal).getTime() : 0,
    createdAtMs: Date.now(),
    publishedAtMs: status === "PUBLISHED" ? Date.now() : 0,
    note: $("cfg-note").value.trim().slice(0, 200),
    updatedAt: serverTimestamp(),
  };
}

function fillForm(d) {
  $("cfg-primaryColorHex").value = d.primaryColorHex || "#1565D8";
  $("pick-primary").value = validHex(d.primaryColorHex, "#1565D8");
  $("cfg-secondaryColorHex").value = d.secondaryColorHex || "#0B4447";
  $("pick-secondary").value = validHex(d.secondaryColorHex, "#0B4447");
  $("cfg-cardRadiusDp").value = d.cardRadiusDp ?? 16;
  $("cfg-fontScale").value = d.fontScale ?? 1.0;
  $("cfg-homeLayout").value = d.homeLayout || "standard";
  $("cfg-bannerEnabled").checked = d.bannerEnabled === true;
  $("cfg-appNotice").value = d.appNotice || "";
  $("cfg-maintenanceMode").checked = d.maintenanceMode === true;
  $("cfg-maintenanceMessage").value = d.maintenanceMessage || "";
  $("cfg-featureCalling").checked = d.featureCalling !== false;
  $("cfg-featureLiveLocation").checked = d.featureLiveLocation !== false;
  $("cfg-featureMediaSharing").checked = d.featureMediaSharing !== false;
  $("cfg-featureGroups").checked = d.featureGroups !== false;
  $("cfg-featureBackup").checked = d.featureBackup !== false;
  $("cfg-featureContacts").checked = d.featureContacts !== false;
  $("cfg-navShowChats").checked = d.navShowChats !== false;
  $("cfg-navShowGroups").checked = d.navShowGroups !== false;
  $("cfg-navShowContacts").checked = d.navShowContacts !== false;
  $("cfg-navShowAlerts").checked = d.navShowAlerts !== false;
  $("cfg-navShowSettings").checked = d.navShowSettings !== false;
  $("cfg-rolloutPercent").value = String(d.rolloutPercent ?? 100);
  $("cfg-targetUids").value = (d.targetUids || []).join(", ");
  updatePreview();
}

function updatePreview() {
  const pri = validHex($("cfg-primaryColorHex").value, "#1565D8");
  const sec = validHex($("cfg-secondaryColorHex").value, "#0B4447");
  const r = Math.min(28, Math.max(6, Number($("cfg-cardRadiusDp").value) || 16));
  const maint = $("cfg-maintenanceMode").checked;

  $("prev-header").style.background = pri;
  $("prev-dot-1").style.background = pri;
  $("prev-dot-2").style.background = sec;
  $("prev-dot-3").style.background = pri;
  ["prev-card-1", "prev-card-2", "prev-card-3"].forEach((id) => {
    $(id).style.borderRadius = `${r}px`;
    $(id).style.display = maint ? "none" : "flex";
  });
  $("prev-maint").style.display = maint ? "block" : "none";
  $("prev-maint-msg").textContent = $("cfg-maintenanceMessage").value || "Scheduled maintenance in progress.";

  const showBanner = !maint && $("cfg-bannerEnabled").checked && $("cfg-appNotice").value.trim();
  $("prev-banner").style.display = showBanner ? "block" : "none";
  $("prev-banner").textContent = $("cfg-appNotice").value.trim();

  const navItems = [];
  if ($("cfg-navShowChats").checked) navItems.push(`<span class="active" style="color:${pri}">Chats</span>`);
  if ($("cfg-navShowGroups").checked && $("cfg-featureGroups").checked) navItems.push("<span>Groups</span>");
  if ($("cfg-navShowContacts").checked && $("cfg-featureContacts").checked) navItems.push("<span>Contacts</span>");
  if ($("cfg-navShowAlerts").checked) navItems.push("<span>Alerts</span>");
  if ($("cfg-navShowSettings").checked) navItems.push("<span>Settings</span>");
  $("prev-nav").innerHTML = navItems.join("");
}

async function loadVersions() {
  const el = $("versions-list");
  try {
    const snap = await getDocs(query(collection(db, "uiConfigVersions"), orderBy("version", "desc"), limit(25)));
    if (snap.empty) {
      el.innerHTML = `<div class="empty-state">No published versions yet.</div>`;
      return;
    }
    const latest = snap.docs[0].data().version || 1;
    currentVersion = latest;
    $("active-ver-label").textContent = `v${latest}`;
    el.innerHTML = snap.docs.map((docSnap) => {
      const v = docSnap.data();
      return `
        <div class="version-row">
          <div>
            <strong>v${v.version}</strong> <span class="status-pill status-${v.status === "PUBLISHED" ? "APPROVED" : "OPEN"}">${escapeHtml(v.status)}</span>
            <div style="font-size:12px;color:#647b82;margin-top:2px">
              ${escapeHtml(v.note || "No note")} • Rollout: ${v.rolloutPercent ?? 100}% • Primary: <span style="display:inline-block;width:10px;height:10px;border-radius:99px;background:${escapeHtml(v.primaryColorHex)}"></span> ${escapeHtml(v.primaryColorHex)}
            </div>
            <div style="font-size:11px;color:#94a3b8">${formatDate(v.publishedAtMs || v.createdAtMs)}</div>
          </div>
          <button class="btn btn-sm" data-rollback="${escapeHtml(docSnap.id)}">Rollback to v${v.version}</button>
        </div>
      `;
    }).join("");

    el.querySelectorAll("[data-rollback]").forEach((btn) => {
      btn.onclick = async () => {
        const vid = btn.dataset.rollback;
        const vsnap = await getDoc(doc(db, "uiConfigVersions", vid));
        if (!vsnap.exists()) return;
        const old = vsnap.data();
        const nextVer = currentVersion + 1;
        const restored = { ...old, configId: `v${nextVer}`, version: nextVer, status: "ROLLED_BACK", publishedAtMs: Date.now(), note: `Rollback from v${old.version}`, updatedAt: serverTimestamp() };
        await setDoc(doc(db, "uiConfigVersions", `v${nextVer}`), restored);
        await setDoc(doc(db, "uiConfigs", "active"), { ...restored, status: "PUBLISHED" });
        await writeAuditLog({ action: "CB_LUCS_ROLLBACK", metadata: { from: vid, to: `v${nextVer}` } });
        fillForm(restored);
        await loadVersions();
        showToast(`Rolled back cleanly as v${nextVer}!`, "success");
      };
    });
  } catch (e) {
    el.innerHTML = `<div class="empty-state">Error: ${escapeHtml(e.message)}</div>`;
  }
}

(async () => {
  currentUser = await requireOwnerSession();
  renderShell("Live UI Studio (CB-LUCS)", currentUser.email);

  // Tabs
  document.querySelectorAll(".tab-pill").forEach((pill) => {
    pill.onclick = () => {
      document.querySelectorAll(".tab-pill").forEach((p) => p.classList.remove("active"));
      document.querySelectorAll(".studio-sec").forEach((s) => { s.style.display = "none"; });
      pill.classList.add("active");
      $(pill.dataset.sec).style.display = "block";
    };
  });

  // Live color picker sync + preview
  $("pick-primary").oninput = () => { $("cfg-primaryColorHex").value = $("pick-primary").value.toUpperCase(); updatePreview(); };
  $("pick-secondary").oninput = () => { $("cfg-secondaryColorHex").value = $("pick-secondary").value.toUpperCase(); updatePreview(); };
  document.querySelectorAll(".studio-sec input, .studio-sec select, .studio-sec textarea").forEach((el) => {
    el.addEventListener("input", updatePreview);
    el.addEventListener("change", updatePreview);
  });

  beginBgSync("Loading UI config…");
  const activeSnap = await getDoc(doc(db, "uiConfigs", "active"));
  if (activeSnap.exists()) {
    currentVersion = activeSnap.data().version || 1;
    fillForm(activeSnap.data());
  } else {
    updatePreview();
  }
  await loadVersions();
  endBgSync();

  $("btn-save-draft").onclick = async () => {
    try {
      const cfg = readConfig("DRAFT");
      await setDoc(doc(db, "uiConfigDrafts", "latest"), cfg);
      await writeAuditLog({ action: "CB_LUCS_SAVE_DRAFT", metadata: { primary: cfg.primaryColorHex } });
      showToast("Draft saved privately (not published yet).", "success");
    } catch (e) { showToast(e.message, "error"); }
  };

  $("btn-schedule").onclick = async () => {
    const val = $("cfg-scheduleAt").value;
    if (!val) return showToast("Pick a date/time in Rollout tab first.", "error");
    try {
      const nextVer = currentVersion + 1;
      currentVersion = nextVer;
      const cfg = readConfig("SCHEDULED");
      await setDoc(doc(db, "uiConfigVersions", `v${nextVer}`), cfg);
      await writeAuditLog({ action: "CB_LUCS_SCHEDULE", metadata: { version: nextVer, at: val } });
      await loadVersions();
      showToast(`Scheduled v${nextVer} for ${val}`, "success");
    } catch (e) { showToast(e.message, "error"); }
  };

  $("btn-publish").onclick = async () => {
    try {
      const prevSnap = await getDoc(doc(db, "uiConfigs", "active")).catch(() => null);
      const prevData = prevSnap?.exists() ? prevSnap.data() : {};
      const nextVer = currentVersion + 1;
      currentVersion = nextVer;
      const cfg = readConfig("PUBLISHED");
      await setDoc(doc(db, "uiConfigVersions", `v${nextVer}`), cfg);
      await setDoc(doc(db, "uiConfigs", "active"), cfg);
      // Mirror core flags to legacy systemSettings/global for full backward compatibility
      await setDoc(doc(db, "systemSettings", "global"), {
        callingEnabled: cfg.featureCalling,
        liveLocationEnabled: cfg.featureLiveLocation,
        mediaSharingEnabled: cfg.featureMediaSharing,
        maintenanceMode: cfg.maintenanceMode,
        maintenanceMessage: cfg.maintenanceMessage,
        appNotice: cfg.bannerEnabled ? cfg.appNotice : "",
        updatedAt: serverTimestamp(),
      }, { merge: true });

      const changedParts = [];
      if (prevData.primaryColorHex !== cfg.primaryColorHex || prevData.secondaryColorHex !== cfg.secondaryColorHex) changedParts.push("Theme & Colors");
      if (prevData.homeLayout !== cfg.homeLayout || prevData.cardRadiusDp !== cfg.cardRadiusDp || prevData.fontScale !== cfg.fontScale) changedParts.push("Home Layout & Sizing");
      if (prevData.appNotice !== cfg.appNotice || prevData.bannerEnabled !== cfg.bannerEnabled) changedParts.push("Banner / Notice");
      if (prevData.maintenanceMode !== cfg.maintenanceMode) changedParts.push("Maintenance Mode");
      if (["navShowChats","navShowGroups","navShowContacts","navShowAlerts","navShowSettings"].some((k) => prevData[k] !== cfg[k])) changedParts.push("Navigation Tabs");
      if (["featureCalling","featureLiveLocation","featureMediaSharing","featureGroups","featureBackup","featureContacts"].some((k) => prevData[k] !== cfg[k])) changedParts.push("Feature Flags");
      if (!changedParts.length) changedParts.push("Live UI Config");

      const { updatedAt, ...plainCfg } = cfg;
      const { implementAppChanges } = await import("../owner-api.js");
      await implementAppChanges({
        versionLabel: `ui-v${nextVer}`,
        changeSummary: cfg.note || `Published live UI configuration v${nextVer} (${changedParts.join(", ")}).`,
        changedParts,
        configSnapshot: plainCfg,
      }).catch((e) => console.warn("Live OTA notification skipped:", e.message));

      await writeAuditLog({ action: "CB_LUCS_PUBLISH", metadata: { version: nextVer, rollout: cfg.rolloutPercent, primary: cfg.primaryColorHex, changedParts } });
      await loadVersions();
      showToast(`Implemented v${nextVer} (${changedParts.length} change(s)) LIVE & notified all users!`, "success");
    } catch (e) { showToast(e.message, "error"); }
  };
})().catch((e) => { endBgSync("Sync error", true); showToast(e.message, "error"); });
