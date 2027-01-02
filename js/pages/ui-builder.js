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
import { renderShell, showToast, escapeHtml, formatDate, confirmDialog, beginBgSync, endBgSync } from "../layout.js";

const $ = (id) => document.getElementById(id);

const COMPONENT_TYPES = [
  { type: "heading", icon: "🔤", label: "Heading", def: { title: "Welcome to CodeBihin", body: "" } },
  { type: "text", icon: "📝", label: "Text", def: { title: "", body: "Write clear info or instructions here." } },
  { type: "banner", icon: "🎯", label: "Banner", def: { title: "Live Notice", body: "Updated straight from the Control Room.", bgHex: "#E6F8F7", textHex: "#0B4447" } },
  { type: "announcement", icon: "📢", label: "Alert Box", def: { title: "Important Notice", body: "Please read the latest update.", bgHex: "#FEF3C7", textHex: "#92400E" } },
  { type: "card", icon: "🃏", label: "Info Card", def: { title: "Featured Service", body: "Tap to learn more.", label: "Open" } },
  { type: "button", icon: "🔘", label: "Button", def: { label: "Tap Here", bgHex: "#19B5AF", textHex: "#FFFFFF", actionType: "show_dialog", actionTarget: "Hello from CodeBihin!" } },
  { type: "image", icon: "🖼", label: "Image", def: { title: "Image caption", imageUrl: "https://priyabratacare-source.github.io/CodeBihin-Owner/assets/logo.svg" } },
  { type: "web_link", icon: "🔗", label: "Web Link", def: { title: "Visit Website", body: "Opens in phone browser", actionType: "open_url", actionTarget: "https://codebihin.in" } },
  { type: "expandable", icon: "❓", label: "FAQ Item", def: { title: "How does this work?", body: "Tap to expand and read the answer." } },
  { type: "info_panel", icon: "💡", label: "Tip Box", def: { title: "Quick Tip", body: "You can reorder blocks anytime." } },
  { type: "rich_text", icon: "📄", label: "Section", def: { title: "Section Title", body: "Add a longer explanation here." } },
  { type: "progress", icon: "⏳", label: "Progress", def: { title: "Loading latest info…" } },
  { type: "divider", icon: "➖", label: "Line", def: {} },
];

const ALLOWLIST_ACTIONS = [
  { value: "none", label: "Do nothing (display only)", ph: "" },
  { value: "show_dialog", label: "Show a popup message", ph: "Type the popup message users will read" },
  { value: "open_url", label: "Open a website link (https://)", ph: "https://codebihin.in" },
  { value: "open_screen", label: "Open another app page (ID)", ph: "e.g. codebihin_services" },
  { value: "open_chats", label: "Go to Chats tab", ph: "" },
  { value: "open_contacts", label: "Go to Contacts", ph: "" },
  { value: "open_settings", label: "Go to Settings", ph: "" },
];

const COLOR_SWATCHES = [
  { bg: "#E6F8F7", txt: "#0B4447", label: "Teal" },
  { bg: "#FEF3C7", txt: "#92400E", label: "Yellow" },
  { bg: "#FEE2E2", txt: "#991B1B", label: "Red" },
  { bg: "#DBEAFE", txt: "#1E40AF", label: "Blue" },
  { bg: "#0B4447", txt: "#FFFFFF", label: "Dark Teal" },
  { bg: "#19B5AF", txt: "#FFFFFF", label: "Bright Teal" },
];

let ownerUser = null;
let allScreens = [];
let activeScreen = null;
let selectedCompIdx = -1;
let dragFromIdx = -1;
let currentVersion = 1;
let userEditedId = false;

function newComp(type) {
  const meta = COMPONENT_TYPES.find((c) => c.type === type) || COMPONENT_TYPES[1];
  return {
    id: `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    type: meta.type,
    title: meta.def.title || "",
    body: meta.def.body || "",
    imageUrl: meta.def.imageUrl || "",
    label: meta.def.label || "",
    bgHex: meta.def.bgHex || "",
    textHex: meta.def.textHex || "",
    paddingDp: 14,
    radiusDp: 16,
    align: "start",
    actionType: meta.def.actionType || "none",
    actionTarget: meta.def.actionTarget || "",
  };
}

function emptyScreen() {
  return {
    screenId: `page_${Date.now().toString(36).slice(-4)}`,
    name: "New Page",
    description: "Official info page",
    icon: "services",
    navLocation: "bottom",
    bgHex: "#FFFFFF",
    accentHex: "#0B4447",
    status: "DRAFT",
    rolloutPercent: 100,
    targetUids: [],
    version: currentVersion,
    components: [
      { ...newComp("heading"), title: "Hello from CodeBihin" },
      { ...newComp("text"), body: "Tap any block on this page to edit your text or add buttons." },
    ],
  };
}

function templateServices() {
  return {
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
      { ...newComp("banner"), title: "Welcome to CodeBihin Services", body: "Updated live — no APK reinstall needed.", bgHex: "#E6F8F7", textHex: "#0B4447" },
      { ...newComp("heading"), title: "Available Services" },
      { ...newComp("card"), title: "24/7 Support Desk", body: "Email admin@codebihin.in or open in-app Support anytime." },
      { ...newComp("image"), title: "CodeBihin Platform", imageUrl: "https://priyabratacare-source.github.io/CodeBihin-Owner/assets/logo.svg" },
      { ...newComp("button"), label: "Open CodeBihin Website", bgHex: "#19B5AF", textHex: "#FFFFFF", actionType: "open_url", actionTarget: "https://codebihin.in" },
    ],
  };
}

function templateNotice() {
  return {
    screenId: "announcements",
    name: "Announcements",
    description: "Latest updates & official notices.",
    icon: "campaign",
    navLocation: "menu",
    bgHex: "#FFFFFF",
    accentHex: "#D97706",
    status: "DRAFT",
    rolloutPercent: 100,
    targetUids: [],
    version: currentVersion,
    components: [
      { ...newComp("announcement"), title: "Important Notice", body: "Write your official announcement message here.", bgHex: "#FEF3C7", textHex: "#92400E" },
      { ...newComp("card"), title: "What's New", body: "Share feature updates or maintenance schedules cleanly." },
      { ...newComp("button"), label: "Got It", bgHex: "#0B4447", textHex: "#FFFFFF", actionType: "open_chats", actionTarget: "" },
    ],
  };
}

function templateHelp() {
  return {
    screenId: "help_faq",
    name: "Help & FAQ",
    description: "Common questions & quick answers.",
    icon: "help",
    navLocation: "menu",
    bgHex: "#FFFFFF",
    accentHex: "#1565D8",
    status: "DRAFT",
    rolloutPercent: 100,
    targetUids: [],
    version: currentVersion,
    components: [
      { ...newComp("heading"), title: "Need Help?" },
      { ...newComp("expandable"), title: "How do I update the app?", body: "Open Alerts → Notifications & Updates and tap Update Changed Files." },
      { ...newComp("expandable"), title: "How do I contact support?", body: "Go to Settings → Contact Us or email admin@codebihin.in." },
      { ...newComp("button"), label: "Open Settings", bgHex: "#1565D8", textHex: "#FFFFFF", actionType: "open_settings", actionTarget: "" },
    ],
  };
}

function validHex(v, fb) {
  return /^#[0-9A-Fa-f]{6}$/.test(String(v || "").trim()) ? String(v).trim().toUpperCase() : fb;
}

function safeId(raw) {
  return String(raw || "").toLowerCase().replace(/[^a-z0-9_-]/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "").slice(0, 48);
}

function setLiveBanner(html) {
  const b = $("live-banner");
  if (!b) return;
  if (!html) { b.style.display = "none"; return; }
  b.innerHTML = html;
  b.style.display = "block";
}

function paintNavChoices(val) {
  $("scr-nav").value = val || "bottom";
  document.querySelectorAll("#nav-choice-group .nav-choice").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.nav === $("scr-nav").value);
  });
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
    ? navItems.map((n) => `• <strong>${escapeHtml(n.label)}</strong> (${n.location === "bottom" ? "Bottom Tab Bar" : "⋮ More Menu"})`).join("<br/>")
    : "No dynamic pages are live yet.";
}

async function broadcastScreensSnapshot(summaryText, pageName) {
  const { implementAppChanges } = await import("../owner-api.js");
  const pubPlain = allScreens
    .filter((s) => s.status === "PUBLISHED")
    .map(({ updatedAt, ...rest }) => rest);
  await implementAppChanges({
    versionLabel: `dib-v${currentVersion}`,
    changeSummary: summaryText,
    changedParts: ["Dynamic Screens (CB-DIB)", pageName || "Pages"],
    screensSnapshot: pubPlain,
  });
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
    activeScreen = allScreens[0] ? structuredClone(allScreens[0]) : templateServices();
    selectedCompIdx = activeScreen.components?.length ? 0 : -1;
    syncFormFromActive();
  }
  renderCanvas();
  renderPropEditor();
  renderPreview();
}

function renderScreensList() {
  const el = $("screens-list");
  if (!allScreens.length) {
    el.innerHTML = `<div style="font-size:12px;color:var(--text-secondary);padding:6px 0">No saved pages yet! Pick a quick template below and click <b>Publish to Phones</b>.</div>`;
    return;
  }
  el.innerHTML = allScreens.map((s) => {
    const cls = s.status === "PUBLISHED" ? "pill-pub" : s.status === "DISABLED" ? "pill-off" : "pill-draft";
    const statusLabel = s.status === "PUBLISHED" ? "LIVE" : s.status === "DISABLED" ? "OFF" : "DRAFT";
    const locLabel = s.navLocation === "bottom" ? "Bottom Tab" : s.navLocation === "menu" ? "⋮ Menu" : "Hidden";
    const active = activeScreen?.screenId === s.screenId ? "active" : "";
    return `
      <div class="screen-item ${active}" data-id="${escapeHtml(s.screenId)}">
        <div class="name">${escapeHtml(s.name)}</div>
        <div class="meta">
          <span>${locLabel} • ${(s.components || []).length} blocks</span>
          <span class="pill-mini ${cls}">${statusLabel}</span>
        </div>
      </div>
    `;
  }).join("");
  el.querySelectorAll(".screen-item").forEach((row) => {
    row.onclick = () => {
      const found = allScreens.find((x) => x.screenId === row.dataset.id);
      if (found) {
        activeScreen = structuredClone(found);
        userEditedId = true;
        selectedCompIdx = activeScreen.components?.length ? 0 : -1;
        syncFormFromActive();
        renderScreensList();
        renderCanvas();
        renderPropEditor();
        renderPreview();
        setLiveBanner("");
      }
    };
  });
}

function syncFormFromActive() {
  if (!activeScreen) return;
  $("scr-name").value = activeScreen.name || "";
  $("scr-id").value = activeScreen.screenId || "";
  $("scr-icon").value = activeScreen.icon || "services";
  paintNavChoices(activeScreen.navLocation || "bottom");
  $("scr-bg").value = validHex(activeScreen.bgHex, "#FFFFFF");
  $("scr-accent").value = validHex(activeScreen.accentHex, "#0B4447");
  $("scr-desc").value = activeScreen.description || "";
  $("rol-pct").value = String(activeScreen.rolloutPercent ?? 100);
  $("rol-uids").value = (activeScreen.targetUids || []).join(", ");
  $("btn-toggle-disable").textContent = activeScreen.status === "DISABLED" ? "Turn Back On" : "Turn Off";
}

function readActiveFromForm() {
  if (!activeScreen) activeScreen = emptyScreen();
  activeScreen.name = $("scr-name").value.trim() || "Untitled Page";
  if (!userEditedId && activeScreen.status === "DRAFT") {
    const auto = safeId(activeScreen.name);
    if (auto.length >= 2) $("scr-id").value = auto;
  }
  activeScreen.screenId = safeId($("scr-id").value || activeScreen.name) || `page_${Date.now().toString(36).slice(-4)}`;
  activeScreen.icon = $("scr-icon").value;
  activeScreen.navLocation = $("scr-nav").value;
  activeScreen.bgHex = validHex($("scr-bg").value, "#FFFFFF");
  activeScreen.accentHex = validHex($("scr-accent").value, "#0B4447");
  activeScreen.description = $("scr-desc").value.trim();
  activeScreen.rolloutPercent = Number($("rol-pct").value) || 100;
  activeScreen.targetUids = $("rol-uids").value.split(",").map((x) => x.trim()).filter(Boolean).slice(0, 100);
  $("scr-id").value = activeScreen.screenId;
}

function renderPalette() {
  const el = $("palette");
  el.innerHTML = COMPONENT_TYPES.map((c) => `
    <button type="button" class="palette-btn" draggable="true" data-type="${c.type}">${c.icon} ${escapeHtml(c.label)}</button>
  `).join("");
  el.querySelectorAll(".palette-btn").forEach((btn) => {
    btn.onclick = () => {
      activeScreen.components = activeScreen.components || [];
      activeScreen.components.push(newComp(btn.dataset.type));
      selectedCompIdx = activeScreen.components.length - 1;
      renderCanvas();
      renderPropEditor();
      renderPreview();
      $("prop-editor")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    };
    btn.ondragstart = (ev) => {
      ev.dataTransfer.setData("text/cb-new-type", btn.dataset.type);
    };
  });
}

function compLabelFor(type) {
  const m = COMPONENT_TYPES.find((x) => x.type === type);
  return m ? `${m.icon} ${m.label}` : type;
}

function compSummary(c) {
  if (c.type === "divider") return "Horizontal divider line";
  return c.title || c.label || c.body?.slice(0, 36) || "(click to edit)";
}

function renderCanvas() {
  const el = $("canvas-list");
  const comps = activeScreen?.components || [];
  if (!comps.length) {
    el.innerHTML = `<div style="text-align:center;color:#64748b;font-size:12.5px;padding:24px">No blocks yet! Click any button above (like <b>Heading</b>, <b>Banner</b>, or <b>Button</b>) to add one.</div>`;
    return;
  }
  el.innerHTML = comps.map((c, idx) => `
    <div class="canvas-card ${idx === selectedCompIdx ? "selected" : ""}" draggable="true" data-idx="${idx}">
      <div style="min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
        <span class="ctype">${escapeHtml(compLabelFor(c.type))}</span>
        <strong class="c-sum" style="font-size:13px;margin-left:6px">${escapeHtml(compSummary(c))}</strong>
      </div>
      <div style="display:flex;gap:4px;flex-shrink:0">
        <button type="button" class="btn btn-sm" data-move="${idx}" data-dir="-1" title="Move Up">↑</button>
        <button type="button" class="btn btn-sm" data-move="${idx}" data-dir="1" title="Move Down">↓</button>
        <button type="button" class="btn btn-sm" data-dup="${idx}" title="Duplicate">⧉</button>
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
      renderPreview();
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
      renderCanvas(); renderPropEditor(); renderPreview();
    };
  });

  el.querySelectorAll("[data-dup]").forEach((btn) => {
    btn.onclick = () => {
      const i = Number(btn.dataset.dup);
      const copy = { ...structuredClone(activeScreen.components[i]), id: newComp("text").id };
      activeScreen.components.splice(i + 1, 0, copy);
      selectedCompIdx = i + 1;
      renderCanvas(); renderPropEditor(); renderPreview();
    };
  });

  el.querySelectorAll("[data-del]").forEach((btn) => {
    btn.onclick = () => {
      activeScreen.components.splice(Number(btn.dataset.del), 1);
      selectedCompIdx = Math.min(selectedCompIdx, activeScreen.components.length - 1);
      renderCanvas(); renderPropEditor(); renderPreview();
    };
  });
}

function updateSelectedCanvasSummary() {
  const c = activeScreen?.components?.[selectedCompIdx];
  const node = document.querySelector(`.canvas-card[data-idx="${selectedCompIdx}"] .c-sum`);
  if (c && node) node.textContent = compSummary(c);
}

function renderPropEditor() {
  const box = $("prop-editor");
  const c = activeScreen?.components?.[selectedCompIdx];
  if (!c) { box.style.display = "none"; return; }
  box.style.display = "block";

  const t = c.type;
  const needTitle = ["heading", "banner", "announcement", "card", "info_panel", "rich_text", "expandable", "web_link", "image", "progress", "text"].includes(t);
  const needBody = ["text", "rich_text", "banner", "announcement", "card", "info_panel", "expandable", "web_link"].includes(t);
  const needLabel = ["button", "card"].includes(t);
  const needImg = t === "image";
  const needAction = ["button", "web_link", "card"].includes(t);
  const needSwatch = ["banner", "announcement", "button", "card", "info_panel"].includes(t);

  if (t === "divider") {
    box.innerHTML = `<div style="font-size:12.5px;color:var(--text-secondary)"><strong>➖ Divider Line</strong> — Adds a clean horizontal line between blocks. No settings needed.</div>`;
    return;
  }

  const titleLabel = t === "heading" ? "Heading Text" : t === "expandable" ? "Question" : t === "progress" ? "Loading Text" : t === "image" ? "Caption (optional)" : "Title";
  const bodyLabel = t === "expandable" ? "Answer" : "Message / Description";
  const currentAct = ALLOWLIST_ACTIONS.find((a) => a.value === c.actionType) || ALLOWLIST_ACTIONS[0];

  box.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
      <strong style="font-size:13.5px;color:#0b4447">Edit: ${escapeHtml(compLabelFor(t))}</strong>
      <button type="button" class="btn btn-sm" id="pe-close">Done</button>
    </div>
    <div class="field-grid">
      ${needTitle ? `<div class="form-field" style="margin:0"><label>${titleLabel}</label><input id="pe-title" class="input" value="${escapeHtml(c.title)}" /></div>` : ""}
      ${needLabel ? `<div class="form-field" style="margin:0"><label>Button Text</label><input id="pe-label" class="input" value="${escapeHtml(c.label)}" /></div>` : ""}
      ${needImg ? `<div class="form-field" style="margin:0;grid-column:1/-1"><label>Image Link (https://...)</label><input id="pe-img" class="input" placeholder="https://..." value="${escapeHtml(c.imageUrl)}" /></div>` : ""}
    </div>
    ${needBody ? `<div class="form-field" style="margin-top:8px"><label>${bodyLabel}</label><textarea id="pe-body" class="input" rows="2">${escapeHtml(c.body)}</textarea></div>` : ""}
    ${needAction ? `
      <div class="field-grid" style="margin-top:8px">
        <div class="form-field" style="margin:0"><label>When user taps it…</label>
          <select id="pe-act" class="input">
            ${ALLOWLIST_ACTIONS.map((a) => `<option value="${a.value}" ${c.actionType === a.value ? "selected" : ""}>${escapeHtml(a.label)}</option>`).join("")}
          </select>
        </div>
        <div class="form-field" id="pe-tgt-wrap" style="margin:0;display:${currentAct.ph ? "block" : "none"}">
          <label id="pe-tgt-lbl">Destination / Message</label>
          <input id="pe-tgt" class="input" placeholder="${escapeHtml(currentAct.ph)}" value="${escapeHtml(c.actionTarget)}" />
        </div>
      </div>
    ` : ""}
    ${needSwatch ? `
      <div style="margin-top:10px">
        <label style="font-size:11.5px;font-weight:700;color:var(--text-secondary)">Quick Color Style</label>
        <div class="swatch-row">
          ${COLOR_SWATCHES.map((sw, i) => `<button type="button" class="swatch" data-sw="${i}" title="${sw.label}" style="background:${sw.bg};border-color:${sw.txt === "#FFFFFF" ? sw.bg : "#cbd5e1"}"></button>`).join("")}
        </div>
      </div>
    ` : ""}
    <details class="adv-details">
      <summary>More styling (alignment, custom colors, spacing)</summary>
      <div class="field-grid" style="margin-top:8px">
        <div class="form-field" style="margin:0"><label>Alignment</label>
          <select id="pe-align" class="input">
            <option value="start" ${c.align === "start" ? "selected" : ""}>Left</option>
            <option value="center" ${c.align === "center" ? "selected" : ""}>Center</option>
            <option value="end" ${c.align === "end" ? "selected" : ""}>Right</option>
          </select>
        </div>
        <div class="form-field" style="margin:0"><label>Background Color</label><input id="pe-bg" type="color" class="input" style="height:38px;padding:2px" value="${validHex(c.bgHex, t === "button" ? "#19B5AF" : "#F8FAFC")}" /></div>
        <div class="form-field" style="margin:0"><label>Text Color</label><input id="pe-txt" type="color" class="input" style="height:38px;padding:2px" value="${validHex(c.textHex, t === "button" ? "#FFFFFF" : "#0F172A")}" /></div>
        <div class="form-field" style="margin:0"><label>Roundness</label><input id="pe-rad" type="number" min="0" max="28" class="input" value="${c.radiusDp || 16}" /></div>
        <div class="form-field" style="margin:0"><label>Inner Space</label><input id="pe-pad" type="number" min="6" max="28" class="input" value="${c.paddingDp || 14}" /></div>
      </div>
    </details>
  `;

  const bind = (id, key, isNum = false) => {
    const el = $(id);
    if (!el) return;
    el.oninput = () => {
      c[key] = isNum ? Number(el.value) : el.value;
      updateSelectedCanvasSummary();
      renderPreview();
    };
  };
  bind("pe-title", "title"); bind("pe-label", "label"); bind("pe-img", "imageUrl");
  bind("pe-body", "body"); bind("pe-align", "align"); bind("pe-bg", "bgHex");
  bind("pe-txt", "textHex"); bind("pe-rad", "radiusDp", true); bind("pe-pad", "paddingDp", true);
  bind("pe-tgt", "actionTarget");

  const actEl = $("pe-act");
  if (actEl) {
    actEl.onchange = () => {
      c.actionType = actEl.value;
      const meta = ALLOWLIST_ACTIONS.find((a) => a.value === c.actionType) || ALLOWLIST_ACTIONS[0];
      const w = $("pe-tgt-wrap");
      const inp = $("pe-tgt");
      if (w) w.style.display = meta.ph ? "block" : "none";
      if (inp) inp.placeholder = meta.ph;
      renderPreview();
    };
  }

  box.querySelectorAll("[data-sw]").forEach((btn) => {
    btn.onclick = () => {
      const sw = COLOR_SWATCHES[Number(btn.dataset.sw)];
      c.bgHex = sw.bg;
      c.textHex = sw.txt;
      if ($("pe-bg")) $("pe-bg").value = sw.bg;
      if ($("pe-txt")) $("pe-txt").value = sw.txt;
      renderPreview();
    };
  });

  $("pe-close").onclick = () => {
    selectedCompIdx = -1;
    renderCanvas();
    renderPropEditor();
    renderPreview();
  };
}

function renderPreview() {
  if (!activeScreen) return;
  const bg = validHex(activeScreen.bgHex, "#FFFFFF");
  const acc = validHex(activeScreen.accentHex, "#0B4447");
  $("prev-screen").style.background = bg;
  $("prev-top").style.background = acc;
  $("prev-title").textContent = activeScreen.name || "Untitled Page";
  $("prev-sub").textContent = activeScreen.description || `v${currentVersion} • ${activeScreen.status}`;

  const bodyEl = $("prev-body");
  bodyEl.innerHTML = (activeScreen.components || []).map((c, idx) => {
    const cBg = validHex(c.bgHex, "");
    const cTxt = validHex(c.textHex, "#0f172a");
    const rad = Math.min(28, Math.max(0, Number(c.radiusDp) || 14));
    const pad = Math.min(22, Math.max(6, Number(c.paddingDp) || 12));
    const align = c.align === "center" ? "center" : c.align === "end" ? "right" : "left";
    const sel = idx === selectedCompIdx ? "sel" : "";
    let inner = "";
    if (c.type === "heading") inner = `<div style="font-size:16px;font-weight:800;text-align:${align};color:${cTxt}">${escapeHtml(c.title || c.label)}</div>`;
    else if (c.type === "divider") inner = `<hr style="border:none;border-top:1px solid #cbd5e1;margin:4px 0"/>`;
    else if (c.type === "progress") inner = `<div style="font-size:11px">${escapeHtml(c.title || "Loading")}<div style="height:5px;border-radius:99px;background:#e2e8f0;overflow:hidden;margin-top:4px"><div style="width:65%;height:100%;background:${acc}"></div></div></div>`;
    else if (c.type === "button") inner = `<div style="background:${cBg || acc};color:${c.textHex ? cTxt : "#fff"};padding:10px;border-radius:${rad}px;text-align:center;font-weight:700;font-size:12.5px">${escapeHtml(c.label || c.title || "Button")}</div>`;
    else if (c.type === "image") inner = `<img src="${escapeHtml(c.imageUrl)}" style="width:100%;max-height:110px;object-fit:cover;border-radius:${rad}px;background:#f1f5f9" />`;
    else if (c.type === "banner" || c.type === "announcement") inner = `<div style="background:${cBg || (c.type === "announcement" ? "#fef3c7" : "#e6f8f7")};color:${c.textHex ? cTxt : (c.type === "announcement" ? "#92400e" : "#0b4447")};padding:${pad}px;border-radius:${rad}px;font-size:11.5px"><strong>${escapeHtml(c.title)}</strong><div>${escapeHtml(c.body)}</div></div>`;
    else if (c.type === "expandable") inner = `<div style="background:#f8fafc;color:${cTxt};padding:10px 12px;border-radius:${rad}px;border:1px solid #e2e8f0;font-size:11.5px"><strong>▸ ${escapeHtml(c.title)}</strong></div>`;
    else inner = `<div style="background:${cBg || "#f8fafc"};color:${cTxt};padding:${pad}px;border-radius:${rad}px;text-align:${align};border:1px solid #e2e8f0;font-size:11.5px"><strong>${escapeHtml(c.title || c.label)}</strong><div>${escapeHtml(c.body)}</div></div>`;
    return `<div class="prev-blk ${sel}" data-pidx="${idx}">${inner}</div>`;
  }).join("") || `<div style="text-align:center;color:#94a3b8;font-size:12px;margin-top:40px">Your page is empty — click a block on the left to add it!</div>`;

  bodyEl.querySelectorAll("[data-pidx]").forEach((node) => {
    node.onclick = () => {
      selectedCompIdx = Number(node.dataset.pidx);
      renderCanvas();
      renderPropEditor();
      renderPreview();
      $("prop-editor")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    };
  });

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
    showToast("Give your page a short name first (at least 2 letters).", "error");
    $("scr-name")?.focus();
    return;
  }

  const btns = [$("btn-save-draft"), $("btn-publish-screen"), $("btn-toggle-disable")];
  btns.forEach((b) => { if (b) b.disabled = true; });
  beginBgSync(newStatus === "PUBLISHED" ? "Publishing to phones…" : "Saving page…");

  try {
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
      const verId = `v${currentVersion}_${activeScreen.screenId}_${Date.now().toString(36)}`;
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
      await broadcastScreensSnapshot(
        $("rol-note").value.trim() || `${newStatus === "PUBLISHED" ? "Published" : "Turned off"} page: ${activeScreen.name}`,
        activeScreen.name
      ).catch((e) => console.warn("Live broadcast skipped:", e.message));
    }

    $("dib-ver-label").textContent = `v${currentVersion}`;
    userEditedId = true;
    syncFormFromActive();
    renderScreensList();
    renderPreview();
    loadVersionsAndAudit();

    if (newStatus === "PUBLISHED") {
      const where = activeScreen.navLocation === "bottom" ? "Bottom Tab Bar" : activeScreen.navLocation === "menu" ? "⋮ More Menu" : "Hidden Link";
      setLiveBanner(`✅ "${escapeHtml(activeScreen.name)}" is now LIVE in Android (${where}) as v${currentVersion}! Open the CodeBihin app to view it.`);
      showToast(`Published "${activeScreen.name}" live to phones!`, "success");
    } else if (newStatus === "DISABLED") {
      setLiveBanner(`⏸ "${escapeHtml(activeScreen.name)}" is turned off and hidden from users.`);
      showToast("Page turned off.", "success");
    } else {
      setLiveBanner("");
      showToast("Draft saved! Click 'Publish to Phones' when ready.", "success");
    }
    endBgSync("Saved");
  } catch (err) {
    endBgSync("Save failed", true);
    showToast(err.message, "error");
  } finally {
    btns.forEach((b) => { if (b) b.disabled = false; });
  }
}

async function loadVersionsAndAudit() {
  try {
    const vSnap = await getDocs(query(collection(db, "ui_versions"), orderBy("createdAtMs", "desc"), limit(15)));
    $("versions-list").innerHTML = vSnap.docs.length
      ? vSnap.docs.map((d) => {
          const v = d.data();
          return `<div class="ver-row"><div><strong>v${v.version}</strong> • ${escapeHtml(v.screenId)} <span class="pill-mini pill-draft">${escapeHtml(v.status)}</span><div style="font-size:11px;color:var(--text-secondary)">${escapeHtml(v.note || "")} • ${formatDate(v.createdAtMs)}</div></div><button class="btn btn-sm" data-rb="${escapeHtml(d.id)}">Undo / Restore</button></div>`;
        }).join("")
      : "No published versions yet.";
    $("versions-list").querySelectorAll("[data-rb]").forEach((btn) => {
      btn.onclick = async () => {
        const docSnap = await getDoc(doc(db, "ui_versions", btn.dataset.rb));
        if (!docSnap.exists() || !docSnap.data().screenSnapshot) return;
        activeScreen = structuredClone(docSnap.data().screenSnapshot);
        userEditedId = true;
        syncFormFromActive();
        await saveScreen("PUBLISHED");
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
      : "No activity yet.";
  } catch (e) { $("audit-list").textContent = e.message; }
}

function loadTemplate(tpl) {
  activeScreen = tpl;
  userEditedId = false;
  selectedCompIdx = 0;
  syncFormFromActive();
  renderScreensList();
  renderCanvas();
  renderPropEditor();
  renderPreview();
  setLiveBanner("");
  showToast(`Loaded "${tpl.name}" template! Edit anything, then click Publish to Phones.`, "success");
}

async function loadBuiltinPages() {
  try {
    const snap = await getDoc(doc(db, "systemSettings", "global"));
    const d = snap.exists() ? snap.data() : {};
    if ($("bi-email")) $("bi-email").value = d.contactEmail || "";
    if ($("bi-web")) $("bi-web").value = d.appWebsiteUrl || "";
    if ($("bi-about")) $("bi-about").value = d.aboutText || "";
    if ($("bi-privacy")) $("bi-privacy").value = d.privacyPolicyText || "";
  } catch (e) {
    console.warn("builtin pages load:", e.message);
  }
}

async function runDeleteActiveScreen() {
  if (!activeScreen?.screenId) return;
  const ok = await confirmDialog({
    title: `Delete "${activeScreen.name}"?`,
    message: "This removes the page from all phones immediately. Your chats stay completely safe.",
    confirmLabel: "Delete Page",
    danger: true,
  });
  if (!ok?.confirmed) return;
  beginBgSync("Deleting page…");
  try {
    await deleteDoc(doc(db, "ui_screens", activeScreen.screenId));
    await logDibAudit("SCREEN_DELETED", activeScreen.screenId, activeScreen.name);
    const deletedName = activeScreen.name;
    allScreens = allScreens.filter((s) => s.screenId !== activeScreen.screenId);
    currentVersion++;
    await syncNavAndConfig();
    await broadcastScreensSnapshot(`Removed page: ${deletedName}`, deletedName).catch(() => {});
    activeScreen = allScreens[0] ? structuredClone(allScreens[0]) : templateServices();
    selectedCompIdx = activeScreen.components?.length ? 0 : -1;
    syncFormFromActive(); renderScreensList(); renderCanvas(); renderPropEditor(); renderPreview();
    setLiveBanner(`🗑 Removed "${escapeHtml(deletedName)}" from Android apps.`);
    showToast("Page deleted.", "success");
    endBgSync("Deleted");
  } catch (err) {
    endBgSync("Delete failed", true);
    showToast(err.message, "error");
  }
}

// Pre-render sidebar & topbar immediately before async owner check
renderShell("App Screen Builder", sessionStorage.getItem("cb_owner_email") || "Verifying owner…", { skipBadges: true });

requireOwnerSession().then(async (user) => {
  ownerUser = user;
  renderShell("App Screen Builder", ownerUser.email);
  renderPalette();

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

  // Tabs (including Built-in App Pages!)
  document.querySelectorAll(".tab-pill").forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll(".tab-pill").forEach((x) => x.classList.remove("active"));
      btn.classList.add("active");
      ["builder", "builtin", "theme", "advanced", "versions"].forEach((t) => {
        const panel = $(`tab-${t}`);
        if (panel) panel.style.display = t === btn.dataset.tab ? "block" : "none";
      });
      if (btn.dataset.tab === "versions") loadVersionsAndAudit();
      if (btn.dataset.tab === "builtin") loadBuiltinPages();
    };
  });

  $("btn-save-builtin")?.addEventListener("click", async () => {
    const contactEmail = $("bi-email")?.value.trim() || "";
    const appWebsiteUrl = $("bi-web")?.value.trim() || "";
    const aboutText = $("bi-about")?.value.trim() || "";
    const privacyPolicyText = $("bi-privacy")?.value.trim() || "";
    if (contactEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(contactEmail)) {
      showToast("Enter a valid contact email address.", "error"); return;
    }
    if (appWebsiteUrl && (!/^https:\/\/[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+(\/[^\s]*)?$/.test(appWebsiteUrl) || appWebsiteUrl.includes(".."))) {
      showToast("Website URL must be a valid https:// domain URL.", "error"); return;
    }
    beginBgSync("Saving app pages live…");
    try {
      const gRef = doc(db, "systemSettings", "global");
      const gSnap = await getDoc(gRef);
      const baseDefaults = gSnap.exists() ? {} : {
        requireApproval: true,
        registrationEnabled: true,
        messagingEnabled: true,
        maintenanceMode: false,
      };
      await setDoc(gRef, {
        ...baseDefaults,
        contactEmail,
        appWebsiteUrl,
        aboutText,
        privacyPolicyText,
        updatedAt: serverTimestamp(),
      }, { merge: true });
      await logDibAudit("BUILTIN_PAGES_UPDATED", "global", `Updated About/Privacy/Contact (${contactEmail || "default"})`);
      setLiveBanner("✅ Built-in About, Privacy Policy, and Contact Email saved live for all phones!");
      showToast("Built-in app pages updated live!", "success");
      endBgSync("Saved");
    } catch (err) {
      endBgSync("Save failed", true);
      showToast(err.message, "error");
    }
  });

  // Visual "Where should this page show?" pills
  document.querySelectorAll("#nav-choice-group .nav-choice").forEach((btn) => {
    btn.onclick = () => {
      paintNavChoices(btn.dataset.nav);
      readActiveFromForm();
      renderPreview();
    };
  });

  $("scr-id").oninput = () => { userEditedId = true; readActiveFromForm(); };
  ["scr-name", "scr-desc", "scr-icon", "scr-bg", "scr-accent"].forEach((id) => {
    $(id).oninput = () => { readActiveFromForm(); renderPreview(); };
  });

  $("btn-new-screen").onclick = () => loadTemplate(emptyScreen());
  $("btn-tpl-services").onclick = () => loadTemplate(templateServices());
  $("btn-tpl-notice").onclick = () => loadTemplate(templateNotice());
  $("btn-tpl-help").onclick = () => loadTemplate(templateHelp());

  $("btn-save-draft").onclick = () => saveScreen("DRAFT");
  $("btn-publish-screen").onclick = () => saveScreen("PUBLISHED");
  $("btn-toggle-disable").onclick = () => saveScreen(activeScreen?.status === "DISABLED" ? "PUBLISHED" : "DISABLED");
  $("btn-delete-screen").onclick = runDeleteActiveScreen;
  $("btn-delete-header")?.addEventListener("click", runDeleteActiveScreen);

  $("btn-save-theme").onclick = async () => {
    beginBgSync("Saving theme…");
    try {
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
      showToast("Theme settings saved!", "success");
      endBgSync("Saved");
    } catch (err) {
      endBgSync("Save failed", true);
      showToast(err.message, "error");
    }
  };

  $("thm-preset").onchange = () => {
    const map = { light: ["#1565D8", "#0B4447"], teal: ["#0B4447", "#19B5AF"], blue: ["#1D4ED8", "#0EA5E9"], dark: ["#0F172A", "#19B5AF"] };
    const [p, s] = map[$("thm-preset").value] || map.light;
    $("thm-primary").value = p;
    $("thm-secondary").value = s;
  };

  beginBgSync("Loading pages…");
  try {
    await loadAllScreens();
    await loadBuiltinPages();
    await syncNavAndConfig();
    endBgSync();
  } catch (err) {
    endBgSync("Load error", true);
    showToast(err.message, "error");
  }
}).catch((err) => {
  endBgSync("Auth error", true);
  showToast(err?.message || "Please sign in again.", "error");
});
