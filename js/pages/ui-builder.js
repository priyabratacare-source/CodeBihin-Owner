import {
  doc,
  getDoc,
  setDoc,
  addDoc,
  deleteDoc,
  getDocs,
  collection,
  query,
  orderBy,
  limit,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db, requireOwnerSession } from "../auth-guard.js";
import { renderShell, showToast, escapeHtml, formatDate, confirmDialog } from "../layout.js";

const $ = (id) => document.getElementById(id);

const COMPONENT_TYPES = [
  { type: "heading", label: "Heading", def: { title: "Welcome to CodeBihin", body: "" } },
  { type: "text", label: "Text", def: { title: "", body: "Write concise info or instructions here." } },
  { type: "rich_text", label: "Rich Text", def: { title: "Section Title", body: "Detailed description rendered safely on Android." } },
  { type: "banner", label: "Banner", def: { title: "Live Update", body: "Delivered without reinstalling the APK." } },
  { type: "announcement", label: "Announcement", def: { title: "Important Notice", body: "Read the latest CodeBihin update." } },
  { type: "card", label: "Card", def: { title: "Featured Service", body: "Tap to learn more.", label: "Open" } },
  { type: "info_panel", label: "Info Panel", def: { title: "Quick Tip", body: "Configure colors, padding, and radius." } },
  { type: "image", label: "Image", def: { title: "Banner image", imageUrl: "https://priyabratacare-source.github.io/CodeBihin-Owner/assets/logo.svg" } },
  { type: "button", label: "Button", def: { label: "Explore Now", actionType: "show_dialog", actionTarget: "Triggered from CB-DIB button!" } },
  { type: "web_link", label: "Web Link", def: { title: "Visit CodeBihin", body: "Opens in browser", actionType: "open_url", actionTarget: "https://codebihin.in" } },
  { type: "expandable", label: "Expandable", def: { title: "Frequently Asked Question", body: "Expandable answer content." } },
  { type: "progress", label: "Progress", def: { title: "Syncing remotely…" } },
  { type: "divider", label: "Divider", def: {} },
];

const ALLOWLIST_ACTIONS = [
  { value: "none", label: "None" },
  { value: "show_dialog", label: "Show Dialog" },
  { value: "open_url", label: "Open External URL (https)" },
  { value: "open_screen", label: "Open Dynamic Screen ID" },
  { value: "open_chats", label: "Open Chats" },
  { value: "open_contacts", label: "Open Contacts" },
  { value: "open_settings", label: "Open Settings" },
];

let ownerUser = null;
let allScreens = [];
let activeScreen = null;
let selectedCompIdx = -1;
let dragFromIdx = -1;
let currentVersion = 1;

function newComp(type) {
  const meta = COMPONENT_TYPES.find((c) => c.type === type) || COMPONENT_TYPES[1];
  return {
    id: `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    type: meta.type,
    title: meta.def.title || "",
    body: meta.def.body || "",
    imageUrl: meta.def.imageUrl || "",
    label: meta.def.label || "",
    bgHex: "",
    textHex: "",
    paddingDp: 14,
    radiusDp: 16,
    align: "start",
    actionType: meta.def.actionType || "none",
    actionTarget: meta.def.actionTarget || "",
  };
}

function emptyScreen() {
  return {
    screenId: `screen_${Date.now().toString(36).slice(-4)}`,
    name: "New Screen",
    description: "",
    icon: "services",
    navLocation: "bottom",
    bgHex: "#FFFFFF",
    accentHex: "#19B5AF",
    status: "DRAFT",
    rolloutPercent: 100,
    targetUids: [],
    version: currentVersion,
    components: [newComp("heading"), newComp("text")],
  };
}

function validHex(v, fb) {
  return /^#[0-9A-Fa-f]{6}$/.test(String(v || "").trim()) ? String(v).trim().toUpperCase() : fb;
}

function safeId(raw) {
  return String(raw || "").toLowerCase().replace(/[^a-z0-9_-]/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "").slice(0, 48);
}

async function logDibAudit(action, screenId, note) {
  try {
    await addDoc(collection(db, "ui_audit_logs"), {
      actorUid: ownerUser.uid,
      actorEmail: ownerUser.email,
      action,
      screenId: screenId || "",
      note: String(note || "").slice(0, 300),
      createdAtMs: Date.now(),
      createdAt: serverTimestamp(),
    });
  } catch (e) {
    console.warn("audit:", e.message);
  }
}

async function syncNavAndConfig() {
  const pubScreens = allScreens.filter((s) => s.status === "PUBLISHED");
  const navItems = pubScreens
    .filter((s) => s.navLocation === "bottom" || s.navLocation === "menu")
    .map((s, i) => ({
      screenId: s.screenId,
      label: s.name,
      icon: s.icon,
      location: s.navLocation,
      order: i,
    }));

  await setDoc(doc(db, "navigation_configurations", "active"), {
    version: currentVersion,
    items: navItems,
    updatedAtMs: Date.now(),
    updatedAt: serverTimestamp(),
  }, { merge: true });

  await setDoc(doc(db, "ui_configurations", "active"), {
    version: currentVersion,
    publishedScreenCount: pubScreens.length,
    publishedScreenIds: pubScreens.map((s) => s.screenId),
    updatedBy: ownerUser.uid,
    updatedAtMs: Date.now(),
    updatedAt: serverTimestamp(),
  }, { merge: true });

  $("nav-summary").innerHTML = navItems.length
    ? navItems.map((n) => `• <strong>${escapeHtml(n.label)}</strong> (${escapeHtml(n.location)})`).join("<br/>")
    : "No dynamic navigation screens published yet.";
}

async function loadAllScreens() {
  const snap = await getDocs(collection(db, "ui_screens"));
  allScreens = snap.docs.map((d) => ({ ...d.data(), screenId: d.id })).sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  const cfg = await getDoc(doc(db, "ui_configurations", "active")).catch(() => null);
  if (cfg?.exists() && Number(cfg.data().version)) {
    currentVersion = Number(cfg.data().version);
  }
  $("dib-ver-label").textContent = `v${currentVersion}`;
  renderScreensList();
  if (!activeScreen) {
    activeScreen = allScreens[0] ? structuredClone(allScreens[0]) : emptyScreen();
    syncFormFromActive();
  }
  renderCanvas();
  renderPreview();
}

function renderScreensList() {
  const el = $("screens-list");
  if (!allScreens.length) {
    el.innerHTML = `<div style="font-size:12px;color:var(--text-secondary)">No screens yet. Click <b>+ New</b> or use the <b>CodeBihin Services Template</b>.</div>`;
    return;
  }
  el.innerHTML = allScreens.map((s) => {
    const cls = s.status === "PUBLISHED" ? "pill-pub" : s.status === "DISABLED" ? "pill-off" : "pill-draft";
    const active = activeScreen?.screenId === s.screenId ? "active" : "";
    return `
      <div class="screen-item ${active}" data-id="${escapeHtml(s.screenId)}">
        <div class="name">${escapeHtml(s.name)}</div>
        <div class="meta">
          <span>${escapeHtml(s.navLocation)} • ${(s.components || []).length} blocks</span>
          <span class="pill-mini ${cls}">${escapeHtml(s.status)}</span>
        </div>
      </div>
    `;
  }).join("");
  el.querySelectorAll(".screen-item").forEach((row) => {
    row.onclick = () => {
      const found = allScreens.find((x) => x.screenId === row.dataset.id);
      if (found) {
        activeScreen = structuredClone(found);
        selectedCompIdx = -1;
        syncFormFromActive();
        renderScreensList();
        renderCanvas();
        renderPropEditor();
        renderPreview();
      }
    };
  });
}

function syncFormFromActive() {
  if (!activeScreen) return;
  $("scr-name").value = activeScreen.name || "";
  $("scr-id").value = activeScreen.screenId || "";
  $("scr-icon").value = activeScreen.icon || "services";
  $("scr-nav").value = activeScreen.navLocation || "bottom";
  $("scr-bg").value = validHex(activeScreen.bgHex, "#FFFFFF");
  $("scr-accent").value = validHex(activeScreen.accentHex, "#19B5AF");
  $("scr-desc").value = activeScreen.description || "";
  $("rol-pct").value = String(activeScreen.rolloutPercent ?? 100);
  $("rol-uids").value = (activeScreen.targetUids || []).join(", ");
  $("btn-toggle-disable").textContent = activeScreen.status === "DISABLED" ? "Re-enable Screen" : "Disable Screen";
}

function readActiveFromForm() {
  if (!activeScreen) activeScreen = emptyScreen();
  activeScreen.name = $("scr-name").value.trim() || "Untitled Screen";
  activeScreen.screenId = safeId($("scr-id").value || activeScreen.name) || `screen_${Date.now().toString(36).slice(-4)}`;
  activeScreen.icon = $("scr-icon").value;
  activeScreen.navLocation = $("scr-nav").value;
  activeScreen.bgHex = validHex($("scr-bg").value, "#FFFFFF");
  activeScreen.accentHex = validHex($("scr-accent").value, "#19B5AF");
  activeScreen.description = $("scr-desc").value.trim();
  activeScreen.rolloutPercent = Number($("rol-pct").value) || 100;
  activeScreen.targetUids = $("rol-uids").value.split(",").map((x) => x.trim()).filter(Boolean).slice(0, 100);
  $("scr-id").value = activeScreen.screenId;
}

function renderPalette() {
  const el = $("palette");
  el.innerHTML = COMPONENT_TYPES.map((c) => `
    <button type="button" class="palette-btn" draggable="true" data-type="${c.type}">+ ${escapeHtml(c.label)}</button>
  `).join("");
  el.querySelectorAll(".palette-btn").forEach((btn) => {
    btn.onclick = () => {
      activeScreen.components = activeScreen.components || [];
      activeScreen.components.push(newComp(btn.dataset.type));
      selectedCompIdx = activeScreen.components.length - 1;
      renderCanvas();
      renderPropEditor();
      renderPreview();
    };
    btn.ondragstart = (ev) => {
      ev.dataTransfer.setData("text/cb-new-type", btn.dataset.type);
    };
  });
}

function renderCanvas() {
  const el = $("canvas-list");
  const comps = activeScreen?.components || [];
  if (!comps.length) {
    el.innerHTML = `<div style="text-align:center;color:#64748b;font-size:12.5px;padding:24px">Click or drag components from above to build this screen!</div>`;
    return;
  }
  el.innerHTML = comps.map((c, idx) => `
    <div class="canvas-card ${idx === selectedCompIdx ? "selected" : ""}" draggable="true" data-idx="${idx}">
      <div style="min-width:0;flex:1">
        <span class="ctype">${escapeHtml(c.type)}</span>
        <strong style="font-size:13px;margin-left:6px">${escapeHtml(c.title || c.label || c.body?.slice(0, 32) || "(empty)")}</strong>
      </div>
      <div style="display:flex;gap:4px">
        <button type="button" class="btn btn-sm" data-move="${idx}" data-dir="-1" title="Move Up">↑</button>
        <button type="button" class="btn btn-sm" data-move="${idx}" data-dir="1" title="Move Down">↓</button>
        <button type="button" class="btn btn-sm btn-danger" data-del="${idx}" title="Remove">✕</button>
      </div>
    </div>
  `).join("");

  el.querySelectorAll(".canvas-card").forEach((card) => {
    const idx = Number(card.dataset.idx);
    card.onclick = (e) => {
      if (e.target.closest("button")) return;
      selectedCompIdx = idx;
      renderCanvas();
      renderPropEditor();
    };
    card.ondragstart = () => { dragFromIdx = idx; card.classList.add("dragging"); };
    card.ondragend = () => { dragFromIdx = -1; card.classList.remove("dragging"); };
    card.ondragover = (e) => e.preventDefault();
    card.ondrop = (e) => {
      e.preventDefault();
      const newType = e.dataTransfer.getData("text/cb-new-type");
      if (newType) {
        activeScreen.components.splice(idx, 0, newComp(newType));
        selectedCompIdx = idx;
      } else if (dragFromIdx >= 0 && dragFromIdx !== idx) {
        const [moved] = activeScreen.components.splice(dragFromIdx, 1);
        activeScreen.components.splice(idx, 0, moved);
        selectedCompIdx = idx;
      }
      renderCanvas();
      renderPropEditor();
      renderPreview();
    };
  });

  el.querySelectorAll("[data-move]").forEach((btn) => {
    btn.onclick = () => {
      const i = Number(btn.dataset.move), d = Number(btn.dataset.dir);
      const t = i + d;
      if (t < 0 || t >= activeScreen.components.length) return;
      const arr = activeScreen.components;
      [arr[i], arr[t]] = [arr[t], arr[i]];
      selectedCompIdx = t;
      renderCanvas();
      renderPropEditor();
      renderPreview();
    };
  });

  el.querySelectorAll("[data-del]").forEach((btn) => {
    btn.onclick = () => {
      activeScreen.components.splice(Number(btn.dataset.del), 1);
      selectedCompIdx = -1;
      renderCanvas();
      renderPropEditor();
      renderPreview();
    };
  });
}

function renderPropEditor() {
  const box = $("prop-editor");
  const c = activeScreen?.components?.[selectedCompIdx];
  if (!c) { box.style.display = "none"; return; }
  box.style.display = "block";
  box.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
      <strong style="font-size:13px">Edit Block: ${escapeHtml(c.type)}</strong>
      <button type="button" class="btn btn-sm" id="pe-save-preset">Save Reusable Preset</button>
    </div>
    <div class="field-grid">
      <div class="form-field"><label>Title / Caption</label><input id="pe-title" class="input" value="${escapeHtml(c.title)}" /></div>
      <div class="form-field"><label>Button / Link Label</label><input id="pe-label" class="input" value="${escapeHtml(c.label)}" /></div>
      <div class="form-field"><label>Image URL (optional)</label><input id="pe-img" class="input" value="${escapeHtml(c.imageUrl)}" /></div>
      <div class="form-field"><label>Align</label>
        <select id="pe-align" class="input">
          <option value="start" ${c.align === "start" ? "selected" : ""}>Left</option>
          <option value="center" ${c.align === "center" ? "selected" : ""}>Center</option>
          <option value="end" ${c.align === "end" ? "selected" : ""}>Right</option>
        </select>
      </div>
      <div class="form-field"><label>Background Hex (optional)</label><input id="pe-bg" class="input" placeholder="#E6F8F7" value="${escapeHtml(c.bgHex)}" /></div>
      <div class="form-field"><label>Text Color Hex (optional)</label><input id="pe-txt" class="input" placeholder="#0B4447" value="${escapeHtml(c.textHex)}" /></div>
      <div class="form-field"><label>Padding (dp)</label><input id="pe-pad" type="number" min="4" max="32" class="input" value="${c.paddingDp || 14}" /></div>
      <div class="form-field"><label>Corner Radius (dp)</label><input id="pe-rad" type="number" min="0" max="32" class="input" value="${c.radiusDp || 16}" /></div>
      <div class="form-field"><label>Allowlisted Action</label>
        <select id="pe-act" class="input">
          ${ALLOWLIST_ACTIONS.map((a) => `<option value="${a.value}" ${c.actionType === a.value ? "selected" : ""}>${escapeHtml(a.label)}</option>`).join("")}
        </select>
      </div>
      <div class="form-field"><label>Action Target (URL / Screen ID / Dialog)</label><input id="pe-tgt" class="input" value="${escapeHtml(c.actionTarget)}" /></div>
    </div>
    <div class="form-field" style="margin-top:8px"><label>Body Text</label><textarea id="pe-body" class="input" rows="2">${escapeHtml(c.body)}</textarea></div>
  `;
  const bind = (id, key, isNum = false) => {
    $(id).oninput = () => {
      c[key] = isNum ? Number($(id).value) : $(id).value;
      renderCanvas();
      renderPreview();
    };
  };
  bind("pe-title", "title"); bind("pe-label", "label"); bind("pe-img", "imageUrl");
  bind("pe-align", "align"); bind("pe-bg", "bgHex"); bind("pe-txt", "textHex");
  bind("pe-pad", "paddingDp", true); bind("pe-rad", "radiusDp", true);
  bind("pe-act", "actionType"); bind("pe-tgt", "actionTarget"); bind("pe-body", "body");

  $("pe-save-preset").onclick = async () => {
    await setDoc(doc(db, "ui_components", c.id), { ...c, updatedAt: serverTimestamp(), ownerUid: ownerUser.uid });
    showToast("Saved to reusable ui_components library!", "success");
  };
}

function renderPreview() {
  if (!activeScreen) return;
  const bg = validHex(activeScreen.bgHex, "#FFFFFF");
  const acc = validHex(activeScreen.accentHex, "#19B5AF");
  $("prev-screen").style.background = bg;
  $("prev-top").style.background = acc;
  $("prev-title").textContent = activeScreen.name || "Untitled Screen";
  $("prev-sub").textContent = activeScreen.description || `v${currentVersion} • ${activeScreen.status}`;

  const bodyEl = $("prev-body");
  bodyEl.innerHTML = (activeScreen.components || []).map((c) => {
    const cBg = validHex(c.bgHex, "");
    const cTxt = validHex(c.textHex, "#0f172a");
    const rad = Math.min(28, Math.max(0, Number(c.radiusDp) || 14));
    const pad = Math.min(22, Math.max(6, Number(c.paddingDp) || 12));
    const align = c.align === "center" ? "center" : c.align === "end" ? "right" : "left";
    if (c.type === "heading") return `<div style="font-size:16px;font-weight:800;text-align:${align};color:${cTxt}">${escapeHtml(c.title || c.label)}</div>`;
    if (c.type === "divider") return `<hr style="border:none;border-top:1px solid #cbd5e1;margin:2px 0"/>`;
    if (c.type === "progress") return `<div style="font-size:11px">${escapeHtml(c.title || "Loading")}<div style="height:5px;border-radius:99px;background:#e2e8f0;overflow:hidden;margin-top:4px"><div style="width:65%;height:100%;background:${acc}"></div></div></div>`;
    if (c.type === "button") return `<div style="background:${cBg || acc};color:${c.textHex ? cTxt : "#fff"};padding:10px;border-radius:${rad}px;text-align:center;font-weight:700;font-size:12.5px">${escapeHtml(c.label || c.title || "Button")}</div>`;
    if (c.type === "image") return `<img src="${escapeHtml(c.imageUrl)}" style="width:100%;max-height:110px;object-fit:cover;border-radius:${rad}px;background:#f1f5f9" />`;
    if (c.type === "banner" || c.type === "announcement") return `<div style="background:${cBg || (c.type === "announcement" ? "#fef3c7" : "#e6f8f7")};color:${c.textHex ? cTxt : (c.type === "announcement" ? "#92400e" : "#0b4447")};padding:${pad}px;border-radius:${rad}px;font-size:11.5px"><strong>${escapeHtml(c.title)}</strong><div>${escapeHtml(c.body)}</div></div>`;
    return `<div style="background:${cBg || "#f8fafc"};color:${cTxt};padding:${pad}px;border-radius:${rad}px;text-align:${align};border:1px solid #e2e8f0;font-size:11.5px"><strong>${escapeHtml(c.title || c.label)}</strong><div>${escapeHtml(c.body)}</div></div>`;
  }).join("") || `<div style="text-align:center;color:#94a3b8;font-size:12px;margin-top:40px">Empty screen canvas</div>`;

  const navTabs = ["Chats", "Groups"];
  allScreens.filter((s) => s.status === "PUBLISHED" && s.navLocation === "bottom" && s.screenId !== activeScreen.screenId).slice(0, 1).forEach((s) => navTabs.push(s.name.slice(0, 10)));
  if (activeScreen.navLocation === "bottom" && activeScreen.status !== "DISABLED") {
    navTabs.push(`<span class="active" style="color:${acc}">${escapeHtml((activeScreen.name || "New").slice(0, 10))}</span>`);
  }
  navTabs.push("Settings");
  $("prev-nav").innerHTML = navTabs.map((t) => t.startsWith("<span") ? t : `<span>${escapeHtml(t)}</span>`).join("");
}

async function saveScreen(newStatus) {
  readActiveFromForm();
  if (!/^[a-z0-9_-]{2,48}$/.test(activeScreen.screenId)) {
    showToast("Screen ID must be 2–48 lowercase letters, digits, _ or -", "error");
    return;
  }
  if (newStatus === "PUBLISHED") currentVersion++;
  activeScreen.status = newStatus;
  activeScreen.version = currentVersion;
  const payload = {
    ...activeScreen,
    ownerUid: ownerUser.uid,
    updatedAtMs: Date.now(),
    publishedAtMs: newStatus === "PUBLISHED" ? Date.now() : (activeScreen.publishedAtMs || 0),
    updatedAt: serverTimestamp(),
  };

  await setDoc(doc(db, "ui_screens", activeScreen.screenId), payload);
  await setDoc(doc(db, "ui_rollouts", activeScreen.screenId), {
    screenId: activeScreen.screenId,
    rolloutPercent: activeScreen.rolloutPercent,
    targetUids: activeScreen.targetUids,
    updatedAtMs: Date.now(),
    updatedAt: serverTimestamp(),
  });

  if (newStatus === "PUBLISHED" || newStatus === "DISABLED") {
    const verId = `v${currentVersion}_${activeScreen.screenId}`;
    await setDoc(doc(db, "ui_versions", verId), {
      versionId: verId,
      version: currentVersion,
      screenId: activeScreen.screenId,
      screenSnapshot: payload,
      note: $("rol-note").value.trim() || `${newStatus} ${activeScreen.name}`,
      status: newStatus,
      actorUid: ownerUser.uid,
      createdAtMs: Date.now(),
    });
    await setDoc(doc(db, "ui_publications", "latest"), {
      version: currentVersion,
      lastScreenId: activeScreen.screenId,
      lastStatus: newStatus,
      publishedBy: ownerUser.uid,
      publishedAtMs: Date.now(),
      updatedAt: serverTimestamp(),
    });
  }

  await logDibAudit(`SCREEN_${newStatus}`, activeScreen.screenId, `${activeScreen.name} (v${currentVersion})`);
  const idx = allScreens.findIndex((s) => s.screenId === activeScreen.screenId);
  if (idx >= 0) allScreens[idx] = structuredClone(payload); else allScreens.push(structuredClone(payload));
  await syncNavAndConfig();
  if (newStatus === "PUBLISHED" || newStatus === "DISABLED") {
    try {
      const { implementAppChanges } = await import("../owner-api.js");
      const pubPlain = allScreens
        .filter((s) => s.status === "PUBLISHED")
        .map(({ updatedAt, ...rest }) => rest);
      await implementAppChanges({
        versionLabel: `dib-v${currentVersion}`,
        changeSummary: $("rol-note").value.trim() || `${newStatus === "PUBLISHED" ? "Published" : "Disabled"} dynamic screen: ${activeScreen.name}`,
        changedParts: ["Dynamic Screens (CB-DIB)", activeScreen.name],
        screensSnapshot: pubPlain,
      });
    } catch (e) {
      console.warn("CB-DIB live broadcast skipped:", e.message);
    }
  }

  $("dib-ver-label").textContent = `v${currentVersion}`;
  syncFormFromActive();
  renderScreensList();
  renderPreview();
  loadVersionsAndAudit();
  showToast(`Screen "${activeScreen.name}" saved as ${newStatus} & pushed live!`, "success");
}

async function loadVersionsAndAudit() {
  try {
    const vSnap = await getDocs(query(collection(db, "ui_versions"), orderBy("createdAtMs", "desc"), limit(15)));
    $("versions-list").innerHTML = vSnap.docs.length
      ? vSnap.docs.map((d) => {
          const v = d.data();
          return `<div class="ver-row"><div><strong>v${v.version}</strong> • ${escapeHtml(v.screenId)} <span class="pill-mini pill-draft">${escapeHtml(v.status)}</span><div style="font-size:11px;color:var(--text-secondary)">${escapeHtml(v.note || "")} • ${formatDate(v.createdAtMs)}</div></div><button class="btn btn-sm" data-rb="${escapeHtml(d.id)}">Rollback</button></div>`;
        }).join("")
      : "No published versions yet.";
    $("versions-list").querySelectorAll("[data-rb]").forEach((btn) => {
      btn.onclick = async () => {
        const docSnap = await getDoc(doc(db, "ui_versions", btn.dataset.rb));
        if (!docSnap.exists() || !docSnap.data().screenSnapshot) return;
        activeScreen = structuredClone(docSnap.data().screenSnapshot);
        syncFormFromActive();
        await saveScreen("PUBLISHED");
        showToast("Rolled back & republished!", "success");
      };
    });
  } catch (e) { $("versions-list").textContent = e.message; }

  try {
    const aSnap = await getDocs(query(collection(db, "ui_audit_logs"), orderBy("createdAtMs", "desc"), limit(20)));
    $("audit-list").innerHTML = aSnap.docs.length
      ? aSnap.docs.map((d) => {
          const l = d.data();
          return `<div class="ver-row"><div><strong>${escapeHtml(l.action)}</strong> • ${escapeHtml(l.screenId || "global")}<div style="color:var(--text-secondary)">${escapeHtml(l.note || "")} • ${formatDate(l.createdAtMs)}</div></div></div>`;
        }).join("")
      : "No audit logs yet.";
  } catch (e) { $("audit-list").textContent = e.message; }
}

renderShell("Dynamic Interface Builder (CB-DIB)", sessionStorage.getItem("cb_owner_email") || "Verifying owner…", { skipBadges: true });

requireOwnerSession().then(async (user) => {
  ownerUser = user;
  renderShell("Dynamic Interface Builder (CB-DIB)", ownerUser.email);
  renderPalette();

  // Drag onto empty canvas support
  $("canvas-list").ondragover = (e) => e.preventDefault();
  $("canvas-list").ondrop = (e) => {
    const newType = e.dataTransfer.getData("text/cb-new-type");
    if (newType && e.target === $("canvas-list")) {
      activeScreen.components = activeScreen.components || [];
      activeScreen.components.push(newComp(newType));
      selectedCompIdx = activeScreen.components.length - 1;
      renderCanvas(); renderPropEditor(); renderPreview();
    }
  };

  // Tabs
  document.querySelectorAll(".tab-pill").forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll(".tab-pill").forEach((x) => x.classList.remove("active"));
      btn.classList.add("active");
      ["builder", "screen", "theme", "rollout", "versions"].forEach((t) => {
        $(`tab-${t}`).style.display = t === btn.dataset.tab ? "block" : "none";
      });
      if (btn.dataset.tab === "versions") loadVersionsAndAudit();
    };
  });

  ["scr-name", "scr-id", "scr-desc", "scr-icon", "scr-nav", "scr-bg", "scr-accent"].forEach((id) => {
    $(id).oninput = () => { readActiveFromForm(); renderPreview(); };
  });

  $("btn-new-screen").onclick = () => {
    activeScreen = emptyScreen();
    selectedCompIdx = -1;
    syncFormFromActive(); renderScreensList(); renderCanvas(); renderPropEditor(); renderPreview();
  };

  $("btn-seed-services").onclick = () => {
    activeScreen = {
      screenId: "codebihin_services",
      name: "CodeBihin Services",
      description: "Official tools, announcements & support links.",
      icon: "services",
      navLocation: "bottom",
      bgHex: "#FFFFFF",
      accentHex: "#0B4447",
      status: "DRAFT",
      rolloutPercent: 100,
      targetUids: [],
      version: currentVersion,
      components: [
        { ...newComp("banner"), title: "Welcome to CodeBihin Services", body: "This screen was created remotely via CB-DIB with zero APK reinstall.", bgHex: "#E6F8F7", textHex: "#0B4447" },
        { ...newComp("heading"), title: "Available Services" },
        { ...newComp("card"), title: "24/7 Support Desk", body: "Reach admin@codebihin.in or open in-app Support anytime." },
        { ...newComp("image"), title: "CodeBihin Platform", imageUrl: "https://priyabratacare-source.github.io/CodeBihin-Owner/assets/logo.svg" },
        { ...newComp("button"), label: "Open CodeBihin Website", bgHex: "#19B5AF", textHex: "#FFFFFF", actionType: "open_url", actionTarget: "https://codebihin.in" },
      ],
    };
    selectedCompIdx = 0;
    syncFormFromActive(); renderCanvas(); renderPropEditor(); renderPreview();
    showToast("Template loaded! Click 'Publish Screen Live' to push to devices.", "success");
  };

  $("btn-save-draft").onclick = () => saveScreen("DRAFT");
  $("btn-publish-screen").onclick = () => saveScreen("PUBLISHED");
  $("btn-toggle-disable").onclick = () => saveScreen(activeScreen?.status === "DISABLED" ? "PUBLISHED" : "DISABLED");

  $("btn-delete-screen").onclick = async () => {
    if (!activeScreen?.screenId) return;
    const ok = await confirmDialog({
      title: `Delete "${activeScreen.name}"?`,
      message: "Devices will immediately remove this screen from navigation while keeping all chats intact.",
      confirmLabel: "Delete Screen",
      danger: true,
    });
    if (!ok?.confirmed) return;
    await deleteDoc(doc(db, "ui_screens", activeScreen.screenId));
    await logDibAudit("SCREEN_DELETED", activeScreen.screenId, activeScreen.name);
    allScreens = allScreens.filter((s) => s.screenId !== activeScreen.screenId);
    await syncNavAndConfig();
    activeScreen = allScreens[0] ? structuredClone(allScreens[0]) : emptyScreen();
    syncFormFromActive(); renderScreensList(); renderCanvas(); renderPropEditor(); renderPreview();
    showToast("Screen deleted.", "success");
  };

  $("btn-save-theme").onclick = async () => {
    const preset = $("thm-preset").value;
    await setDoc(doc(db, "theme_configurations", "active"), {
      preset,
      primaryColorHex: validHex($("thm-primary").value, "#1565D8"),
      secondaryColorHex: validHex($("thm-secondary").value, "#0B4447"),
      cornerRadiusDp: Math.min(28, Math.max(4, Number($("thm-radius").value) || 16)),
      updatedBy: ownerUser.uid,
      updatedAtMs: Date.now(),
      updatedAt: serverTimestamp(),
    });
    await logDibAudit("THEME_SAVED", "global", `Preset=${preset}`);
    await syncNavAndConfig();
    showToast("Global theme & navigation configuration saved!", "success");
  };

  $("thm-preset").onchange = () => {
    const map = { light: ["#1565D8", "#0B4447"], teal: ["#0B4447", "#19B5AF"], blue: ["#1D4ED8", "#0EA5E9"], dark: ["#0F172A", "#19B5AF"] };
    const [p, s] = map[$("thm-preset").value] || map.light;
    $("thm-primary").value = p;
    $("thm-secondary").value = s;
  };

  await loadAllScreens();
  await syncNavAndConfig();
});
