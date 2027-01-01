import { collection, getDocs } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db, requireOwnerSession } from "../auth-guard.js";
import { renderShell, escapeHtml, showToast, beginBgSync, endBgSync } from "../layout.js";
import {
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY,
  fetchAppDevicesFromSupabase,
  fetchLocationSharesFromSupabase,
  upsertLocationShareInSupabase,
  deleteLocationShareFromSupabase,
} from "../supabase-config.js";

const CACHE_KEY = "cb_locations_cache_v1";
const OWNER_COORDS_KEY = "cb_owner_coords_v1";

let map = null;
let markersLayer = null;
let markerByUid = new Map();
let ownerMarker = null;
let ownerCoords = null;
let hasInitialFit = false;
let ownerVerified = false;
let lastSupaLocs = [];
let lastSupaDevs = [];
let latestRows = [];
let userMap = new Map();
let autoTimer = null;

// HARD LOGIC: Always render sidebar menu & topbar immediately before async auth/network calls!
renderShell("Location Tracking", sessionStorage.getItem("cb_owner_email") || "Verifying owner…", { skipBadges: true });

function setLoadStatus(text) {
  const msEl = document.getElementById("loc-load-ms");
  if (msEl) msEl.textContent = text;
}

function setInlineSync(text, color = "") {
  const el = document.getElementById("loc-inline-sync");
  if (!el) return;
  el.textContent = text;
  el.style.color = color || "var(--primary-dark)";
}

function showPageError(msg) {
  const el = document.getElementById("loc-error-banner");
  if (!el) return;
  if (!msg) {
    el.style.display = "none";
    el.textContent = "";
    return;
  }
  el.style.display = "block";
  el.textContent = msg;
}

function showPermBanner(msg) {
  const b = document.getElementById("owner-perm-banner");
  const m = document.getElementById("owner-perm-msg");
  if (m && msg) m.textContent = msg;
  if (b) b.style.display = "block";
}

function hidePermBanner() {
  const b = document.getElementById("owner-perm-banner");
  if (b) b.style.display = "none";
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function fmtDist(km) {
  if (km == null || Number.isNaN(km)) return "—";
  return km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(2)} km`;
}

function formatTs(row) {
  const ms = Number(row.updated_at_ms || 0);
  if (ms > 0) return new Date(ms).toLocaleString();
  if (row.updated_at) {
    const d = new Date(row.updated_at);
    if (!Number.isNaN(d.getTime())) return d.toLocaleString();
  }
  return "No ping yet";
}

function initMapSafe() {
  const mapEl = document.getElementById("map");
  if (!mapEl) return;
  mapEl.style.display = "block";
  if (!window.L) {
    mapEl.innerHTML = `<div style="padding:20px;text-align:center;color:#64748b">Map library failed to load (offline or blocked CDN). Device list below still works live.</div>`;
    return;
  }
  if (map) {
    try { map.invalidateSize(); } catch {}
    return;
  }
  mapEl.innerHTML = "";
  try {
    map = L.map("map", { zoomControl: true }).setView([20.5937, 78.9629], 5);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "© OpenStreetMap",
      maxZoom: 19,
    }).addTo(map);
    markersLayer = L.layerGroup().addTo(map);
    setTimeout(() => { try { map?.invalidateSize(); } catch {} }, 250);
    setTimeout(() => { try { map?.invalidateSize(); } catch {} }, 800);
    if (!window.__cbMapResize) {
      window.__cbMapResize = true;
      window.addEventListener("resize", () => { try { map?.invalidateSize(); } catch {} });
    }
    if (ownerCoords) drawOwnerMarker();
  } catch (err) {
    mapEl.innerHTML = `<div style="padding:20px;text-align:center;color:#991b1b">Could not initialize map: ${escapeHtml(err?.message || "unknown error")}</div>`;
  }
}

function drawOwnerMarker() {
  if (!map || !window.L || !ownerCoords) return;
  if (ownerMarker) {
    try { map.removeLayer(ownerMarker); } catch {}
  }
  ownerMarker = L.circleMarker([ownerCoords.lat, ownerCoords.lon], {
    radius: 10,
    color: "#0b4447",
    fillColor: "#19b5af",
    fillOpacity: 0.92,
  }).addTo(map).bindPopup("<strong>You (Owner)</strong>");
}

function applyOwnerCoords(lat, lon, sourceLabel = "Owner") {
  ownerCoords = { lat: Number(lat), lon: Number(lon) };
  try { sessionStorage.setItem(OWNER_COORDS_KEY, JSON.stringify(ownerCoords)); } catch {}
  const pill = document.getElementById("owner-loc-pill");
  if (pill) {
    pill.innerHTML = `${escapeHtml(sourceLabel)}: <strong>${ownerCoords.lat.toFixed(4)}, ${ownerCoords.lon.toFixed(4)}</strong> • <span id="loc-load-ms">Ready</span>`;
  }
  hidePermBanner();
  drawOwnerMarker();
  renderRows(true);
}

function isValidCoord(latRaw, lonRaw) {
  if (latRaw == null || lonRaw == null) return false;
  const lat = Number(latRaw);
  const lon = Number(lonRaw);
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
}

function renderRows(forceFit = false) {
  const listEl = document.getElementById("loc-list");
  if (!listEl) return;
  const q = (document.getElementById("loc-search")?.value || "").trim().toLowerCase();
  const maxKm = Number(document.getElementById("loc-radius")?.value) || 0;
  const statusFilter = document.getElementById("loc-status-filter")?.value || "ALL";

  const allEnriched = latestRows.map((r) => {
    const u = userMap.get(r.user_id) || {};
    const lat = Number(r.latitude);
    const lon = Number(r.longitude);
    const hasCoords = isValidCoord(r.latitude, r.longitude);
    const distKm = ownerCoords && hasCoords
      ? haversineKm(ownerCoords.lat, ownerCoords.lon, lat, lon)
      : null;
    return {
      ...r,
      display_name: r.display_name || u.displayName || u.email || r.user_id,
      email: u.email || r.email || "",
      online: r.online_dev === true || u.online === true,
      device_info: r.device_info || u.deviceInfo || "",
      app_version: r.app_version || "",
      location_status: r.location_status || "UNKNOWN",
      location_error: r.location_error || "",
      loc_source: r.loc_source || "",
      lat,
      lon,
      hasCoords,
      distKm,
    };
  });

  // Update overall KPI cards (unfiltered totals)
  const kpiTotal = document.getElementById("kpi-loc-total");
  const kpiOnline = document.getElementById("kpi-loc-online");
  const kpiGps = document.getElementById("kpi-loc-gps");
  if (kpiTotal) kpiTotal.textContent = String(allEnriched.length);
  if (kpiOnline) kpiOnline.textContent = String(allEnriched.filter((r) => r.online).length);
  if (kpiGps) kpiGps.textContent = String(allEnriched.filter((r) => r.hasCoords).length);

  let enriched = allEnriched;
  if (statusFilter === "ONLINE") enriched = enriched.filter((r) => r.online);
  if (statusFilter === "LOCATED") enriched = enriched.filter((r) => r.hasCoords);
  if (q) {
    enriched = enriched.filter((r) =>
      `${r.display_name} ${r.email} ${r.user_id} ${r.device_info} ${r.app_version}`.toLowerCase().includes(q)
    );
  }
  if (maxKm > 0) {
    if (!ownerCoords) {
      showPermBanner("Set your Owner location first to filter nearby devices by radius.");
    } else {
      enriched = enriched.filter((r) => r.distKm != null && r.distKm <= maxKm);
    }
  }
  if (ownerCoords) {
    enriched.sort((a, b) => (a.distKm ?? 999999) - (b.distKm ?? 999999));
  } else {
    enriched.sort((a, b) => (b.hasCoords ? 1 : 0) - (a.hasCoords ? 1 : 0) || (Number(b.updated_at_ms || 0) - Number(a.updated_at_ms || 0)));
  }

  const countEl = document.getElementById("loc-count");
  if (countEl) countEl.textContent = String(enriched.length);
  if (markersLayer) markersLayer.clearLayers();
  markerByUid = new Map();
  const bounds = [];
  if (ownerCoords && isValidCoord(ownerCoords.lat, ownerCoords.lon)) {
    bounds.push([ownerCoords.lat, ownerCoords.lon]);
  }

  if (!enriched.length) {
    listEl.innerHTML = `<div style="padding:14px 0;color:#64748b">No matching devices/users found yet. Enable <strong>CodeBihin Internal Location System</strong> in <a href="settings.html">System Settings</a> to collect device GPS pings.</div>`;
    return;
  }

  listEl.innerHTML = enriched.map((r) => {
    if (r.hasCoords && markersLayer && window.L) {
      bounds.push([r.lat, r.lon]);
      try {
        const marker = L.marker([r.lat, r.lon])
          .addTo(markersLayer)
          .bindPopup(
            `<strong>${escapeHtml(r.display_name)}</strong>` +
            (r.app_version ? ` <span style="font-size:11px;color:#0f766e">(${escapeHtml(r.app_version)})</span>` : "") +
            `<br/>${r.lat.toFixed(5)}, ${r.lon.toFixed(5)}` +
            (r.loc_source ? `<br/><span style="font-size:11px;color:#475569">${escapeHtml(r.loc_source)}</span>` : "") +
            (r.distKm != null ? `<br/>Distance from Owner: <b>${fmtDist(r.distKm)}</b>` : "") +
            `<br/><a href="https://maps.google.com/?q=${r.lat},${r.lon}" target="_blank" rel="noopener">Open in Google Maps</a>`
          );
        markerByUid.set(r.user_id, marker);
      } catch {}
    }
    const dot = r.online ? `<span style="color:#10b981;font-weight:700">● Online</span>` : `<span style="color:#94a3b8">○ Offline</span>`;
    const verBadge = r.app_version
      ? `<span style="background:#dbeafe;color:#1e40af;padding:1px 7px;border-radius:99px;font-weight:700;font-size:10.5px;margin-left:4px">${escapeHtml(r.app_version)}</span>`
      : "";
    const gpsBadge = r.location_status === "ALL_TIME"
      ? `<span style="background:#d1fae5;color:#065f46;padding:1px 7px;border-radius:99px;font-weight:700;font-size:10.5px;margin-left:4px">GPS All-time</span>`
      : r.location_status === "WHILE_USING"
        ? `<span style="background:#fef3c7;color:#92400e;padding:1px 7px;border-radius:99px;font-weight:700;font-size:10.5px;margin-left:4px">GPS Foreground</span>`
        : r.location_status === "GPS_OFF"
          ? `<span style="background:#fee2e2;color:#991b1b;padding:1px 7px;border-radius:99px;font-weight:700;font-size:10.5px;margin-left:4px">GPS Off</span>`
          : r.location_status === "DENIED"
            ? `<span style="background:#fee2e2;color:#991b1b;padding:1px 7px;border-radius:99px;font-weight:700;font-size:10.5px;margin-left:4px">Location Denied</span>`
            : "";
    const srcTag = r.loc_source ? ` • <span style="color:#0f766e;font-weight:600">${escapeHtml(r.loc_source)}</span>` : "";
    const coordText = r.hasCoords ? `${r.lat.toFixed(5)}, ${r.lon.toFixed(5)}` : escapeHtml(r.location_error || "No GPS ping yet");
    const mapLink = r.hasCoords
      ? ` • <a href="https://maps.google.com/?q=${r.lat},${r.lon}" target="_blank" rel="noopener" style="color:#0b4447;font-weight:600">Maps ↗</a>`
      : "";
    const locateBtn = r.hasCoords
      ? `<button type="button" class="btn btn-sm" data-locate-uid="${escapeHtml(r.user_id)}" title="Center map on this device">🎯 Locate</button>`
      : "";
    return `<div class="loc-row">
      <div style="min-width:0;flex:1">
        <strong>${escapeHtml(r.display_name)}</strong> ${dot}${verBadge}${gpsBadge}
        <div style="font-size:11.5px;color:#64748b;word-break:break-word">${escapeHtml(r.email || r.user_id)}${r.device_info ? ` • ${escapeHtml(r.device_info)}` : ""}${srcTag}</div>
      </div>
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;justify-content:flex-end">
        <div style="text-align:right">
          ${r.distKm != null ? `<span style="background:#e6f8f7;color:#0b4447;padding:2px 8px;border-radius:99px;font-weight:700;font-size:11.5px">${fmtDist(r.distKm)} away</span>` : ""}
          <div style="font-size:11.5px;margin-top:2px">${coordText}${mapLink} • ${escapeHtml(formatTs(r))}</div>
        </div>
        ${locateBtn}
      </div>
    </div>`;
  }).join("");

  listEl.querySelectorAll("[data-locate-uid]").forEach((btn) => {
    btn.onclick = () => {
      const uid = btn.dataset.locateUid;
      const target = enriched.find((x) => x.user_id === uid);
      if (!target || !target.hasCoords || !map) return;
      document.getElementById("map")?.scrollIntoView({ behavior: "smooth", block: "center" });
      try {
        map.invalidateSize();
        map.flyTo([target.lat, target.lon], 15, { duration: 0.7 });
        setTimeout(() => { markerByUid.get(uid)?.openPopup(); }, 350);
      } catch {}
    };
  });

  if (bounds.length && map && (!hasInitialFit || forceFit)) {
    try {
      map.fitBounds(bounds, { padding: [30, 30], maxZoom: 14 });
      hasInitialFit = true;
    } catch {}
  }
}

function hydrateFromCache() {
  try {
    const savedOwner = JSON.parse(sessionStorage.getItem(OWNER_COORDS_KEY) || "null");
    if (savedOwner && typeof savedOwner.lat === "number" && typeof savedOwner.lon === "number") {
      ownerCoords = savedOwner;
      const pill = document.getElementById("owner-loc-pill");
      if (pill) pill.innerHTML = `Owner: <strong>${ownerCoords.lat.toFixed(4)}, ${ownerCoords.lon.toFixed(4)}</strong> • <span id="loc-load-ms">Cached</span>`;
    }
    const cached = JSON.parse(sessionStorage.getItem(CACHE_KEY) || "null");
    if (cached && Array.isArray(cached.rows) && cached.rows.length) {
      latestRows = cached.rows;
      userMap = new Map(Object.entries(cached.users || {}));
      renderRows();
      populateShareDropdowns();
      setInlineSync("Showing cached data • refreshing…");
    }
  } catch {}
}

function mergeAndRender(forceFit = false) {
  const devByUid = new Map();
  lastSupaDevs.forEach((d) => devByUid.set(d.user_id, d));

  const formatDevLabel = (dev) => dev
    ? `${dev.device_manufacturer || ""} ${dev.device_model || ""} • v${dev.app_version_name || "?"} (${dev.app_version_code || 0})`.trim()
    : "";

  const locByUid = new Map();
  // Prefer internal_map rows over chat room live-location pings; otherwise keep newest per user
  lastSupaLocs.forEach((r) => {
    const existing = locByUid.get(r.user_id);
    const isInternal = r.room_id === "internal_map";
    const existingIsInternal = existing?.room_id === "internal_map";
    if (existing && (existingIsInternal && !isInternal)) return;
    if (existing && existingIsInternal === isInternal && Number(existing.updated_at_ms || 0) >= Number(r.updated_at_ms || 0)) return;
    const dev = devByUid.get(r.user_id);
    locByUid.set(r.user_id, {
      ...r,
      loc_source: isInternal ? "Internal GPS" : "Last Chat Pin",
      device_info: r.device_info || formatDevLabel(dev),
      app_version: dev ? `v${dev.app_version_name} (${dev.app_version_code})` : "",
      location_status: dev?.location_status || "UNKNOWN",
      location_error: dev?.location_error || "",
      online_dev: dev ? (Date.now() - Number(dev.last_seen_ms || 0)) < 180000 : false,
    });
  });

  devByUid.forEach((dev, uid) => {
    if (!locByUid.has(uid)) {
      locByUid.set(uid, {
        user_id: uid,
        display_name: dev.display_name || dev.email || uid,
        email: dev.email || "",
        latitude: null,
        longitude: null,
        device_info: formatDevLabel(dev),
        app_version: `v${dev.app_version_name} (${dev.app_version_code})`,
        location_status: dev.location_status || "UNKNOWN",
        location_error: dev.location_error || "",
        online_dev: (Date.now() - Number(dev.last_seen_ms || 0)) < 180000,
        updated_at_ms: Number(dev.updated_at_ms || 0),
      });
    }
  });

  userMap.forEach((u, uid) => {
    if (!locByUid.has(uid)) {
      locByUid.set(uid, {
        user_id: uid,
        display_name: u.displayName || u.email || uid,
        latitude: null,
        longitude: null,
        updated_at_ms: 0,
      });
    }
  });

  latestRows = [...locByUid.values()];
  try {
    sessionStorage.setItem(CACHE_KEY, JSON.stringify({
      rows: latestRows,
      users: Object.fromEntries(userMap.entries()),
      ts: Date.now(),
    }));
  } catch {}

  renderRows(forceFit);
  populateShareDropdowns();
}

async function loadFirestoreProfiles() {
  if (!ownerVerified) return null;
  const snap = await getDocs(collection(db, "publicProfiles"));
  userMap = new Map();
  snap.docs.forEach((d) => userMap.set(d.id, d.data()));
  mergeAndRender(false);
  return snap;
}

async function loadLocations(opts = {}) {
  const forceFit = Boolean(opts?.forceFit);
  const t0 = performance.now();
  setLoadStatus("Syncing in background…");
  setInlineSync("⟳ Syncing in background…");
  beginBgSync("Syncing locations…");
  showPageError("");

  const tasks = [
    fetch(`${SUPABASE_URL}/rest/v1/live_locations?is_active=eq.true&order=updated_at_ms.desc&limit=300`, {
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}`,
      },
    }).then(async (r) => {
      if (!r.ok) {
        const body = await r.text().catch(() => "");
        throw new Error(`Supabase HTTP ${r.status}: ${body.slice(0, 120)}`);
      }
      return r.json();
    }),
    fetchAppDevicesFromSupabase(200),
  ];
  if (ownerVerified) tasks.push(getDocs(collection(db, "publicProfiles")));

  const results = await Promise.allSettled(tasks);
  const locOutcome = results[0];
  const devOutcome = results[1];
  const usersOutcome = results[2];

  const errors = [];
  if (locOutcome.status === "fulfilled" && Array.isArray(locOutcome.value)) {
    lastSupaLocs = locOutcome.value;
  } else if (locOutcome.status === "rejected") {
    errors.push(locOutcome.reason?.message || "Supabase locations unavailable");
  }

  if (devOutcome.status === "fulfilled" && Array.isArray(devOutcome.value)) {
    lastSupaDevs = devOutcome.value;
  } else if (devOutcome.status === "rejected") {
    errors.push(`Devices: ${devOutcome.reason?.message || "unavailable"}`);
  }

  if (usersOutcome) {
    if (usersOutcome.status === "fulfilled" && usersOutcome.value) {
      userMap = new Map();
      usersOutcome.value.docs.forEach((d) => userMap.set(d.id, d.data()));
    } else if (usersOutcome.status === "rejected") {
      errors.push(`Firestore profiles: ${usersOutcome.reason?.message || "unavailable"}`);
    }
  }

  mergeAndRender(forceFit);
  const tsStr = new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  if (errors.length) {
    showPageError(`Background sync partial warning: ${errors.join(" | ")}`);
    setInlineSync(`⚠ Partial sync • ${tsStr}`, "#b45309");
    endBgSync("Locations partial", true);
  } else {
    setInlineSync(`✓ Updated ${tsStr}`, "#047857");
    endBgSync();
  }
  setLoadStatus(`Synced • ${Math.round(performance.now() - t0)} ms`);
}

async function requestOwnerLocation() {
  if (!navigator.geolocation) {
    showPermBanner("Your browser does not support Geolocation. Use 'Set Manually' to enter coordinates.");
    return;
  }

  // Check current permission state cleanly before calling geolocation
  if (navigator.permissions?.query) {
    try {
      const perm = await navigator.permissions.query({ name: "geolocation" });
      if (perm.state === "denied") {
        showPermBanner("Location permission is blocked in your browser. Click the lock/settings icon in the address bar → set Location to Allow → click Allow / Retry (or use Set Manually).");
        return;
      }
    } catch {}
  }

  showToast("Requesting Owner location permission…", "");
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      applyOwnerCoords(pos.coords.latitude, pos.coords.longitude, "Owner");
      showToast("Owner location updated & distances calculated!", "success");
    },
    (err) => {
      const msg = err.code === 1
        ? "Owner location permission was not granted. Please allow Location in your browser site settings and click Allow / Retry — or enter coordinates manually below."
        : err.code === 2
          ? "Device location is currently unavailable. Turn on GPS/Location Services and retry, or enter coordinates manually."
          : "Location request timed out. Move to open signal and click Allow / Retry, or enter coordinates manually.";
      showPermBanner(msg);
      showToast("Location permission needed", "error");
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
  );
}

function exportCsv() {
  const header = "user_id,display_name,email,latitude,longitude,distance_km,updated_at\n";
  const body = latestRows.map((r) => {
    const lat = Number(r.latitude), lon = Number(r.longitude);
    const has = r.latitude != null && r.longitude != null && !Number.isNaN(lat) && !Number.isNaN(lon);
    const d = ownerCoords && has ? haversineKm(ownerCoords.lat, ownerCoords.lon, lat, lon).toFixed(3) : "";
    const u = userMap.get(r.user_id) || {};
    return `"${r.user_id}","${String(r.display_name || "").replace(/"/g, '""')}","${String(u.email || "").replace(/"/g, '""')}",${has ? lat : ""},${has ? lon : ""},${d},"${formatTs(r)}"`;
  }).join("\n");
  const blob = new Blob([header + body], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `codebihin-locations-${Date.now()}.csv`;
  a.click();
}

function bindEvents() {
  const bind = (id, ev, fn) => { const el = document.getElementById(id); if (el) el[ev] = fn; };
  bind("btn-my-loc", "onclick", requestOwnerLocation);
  bind("btn-retry-owner-loc", "onclick", requestOwnerLocation);
  bind("btn-toggle-manual-loc", "onclick", () => {
    const f = document.getElementById("manual-loc-form");
    if (f) f.style.display = f.style.display === "flex" ? "none" : "flex";
  });
  bind("btn-save-manual-loc", "onclick", () => {
    const lat = Number(document.getElementById("manual-lat")?.value);
    const lon = Number(document.getElementById("manual-lon")?.value);
    if (Number.isNaN(lat) || Number.isNaN(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      showToast("Enter valid latitude (-90..90) and longitude (-180..180).", "error");
      return;
    }
    applyOwnerCoords(lat, lon, "Owner (Manual)");
    showToast("Manual Owner coordinates applied!", "success");
  });
  bind("btn-refresh-map", "onclick", () => {
    loadLocations({ forceFit: true });
    loadShareRules();
  });
  bind("btn-export-csv", "onclick", exportCsv);
  bind("loc-search", "oninput", () => renderRows(false));
  bind("loc-radius", "onchange", () => renderRows(false));
  bind("loc-status-filter", "onchange", () => renderRows(false));
  bind("loc-auto", "onchange", (e) => {
    clearInterval(autoTimer);
    const ms = Number(e.target.value);
    if (ms > 0) autoTimer = setInterval(() => loadLocations({ forceFit: false }), ms);
  });
  bind("share-scope", "onchange", (e) => {
    const wrap = document.getElementById("share-viewer-wrap");
    if (wrap) wrap.style.display = e.target.value === "USER" ? "block" : "none";
  });
  bind("btn-add-share", "onclick", async () => {
    if (!ownerUidCurrent) {
      showToast("Verifying owner session, try again in a second.", "error");
      return;
    }
    const subSel = document.getElementById("share-subject");
    const scopeSel = document.getElementById("share-scope");
    const vwrSel = document.getElementById("share-viewer");
    const subjectUid = subSel?.value || "";
    const subjectName = subSel?.options?.[subSel.selectedIndex]?.text || subjectUid;
    const viewerScope = scopeSel?.value || "ALL";
    const viewerUid = viewerScope === "USER" ? (vwrSel?.value || "") : "";
    const viewerName = viewerScope === "USER" ? (vwrSel?.options?.[vwrSel.selectedIndex]?.text || viewerUid) : "All Users";
    if (!subjectUid) { showToast("Select a user to share.", "error"); return; }
    if (viewerScope === "USER" && !viewerUid) { showToast("Select a viewer user.", "error"); return; }
    try {
      beginBgSync("Saving live share…");
      await upsertLocationShareInSupabase({
        subjectUid,
        subjectName,
        viewerScope,
        viewerUid,
        viewerName,
        sharedByUid: ownerUidCurrent,
      });
      showToast(`Live location of ${subjectName} shared to ${viewerName}!`, "success");
      await loadShareRules();
      endBgSync("Share enabled");
    } catch (err) {
      endBgSync("Share error", true);
      showToast(err.message, "error");
    }
  });
}

let ownerUidCurrent = "";

function populateShareDropdowns() {
  const subSel = document.getElementById("share-subject");
  const vwrSel = document.getElementById("share-viewer");
  if (!subSel || !vwrSel) return;
  const opts = latestRows
    .map((r) => `<option value="${escapeHtml(r.user_id)}">${escapeHtml(r.display_name || r.email || r.user_id)}</option>`)
    .join("");
  if (opts) {
    const prevSub = subSel.value;
    const prevVwr = vwrSel.value;
    subSel.innerHTML = opts;
    vwrSel.innerHTML = opts;
    if (prevSub) subSel.value = prevSub;
    if (prevVwr) vwrSel.value = prevVwr;
  }
}

async function loadShareRules() {
  populateShareDropdowns();
  const listEl = document.getElementById("share-rules-list");
  const kpiShares = document.getElementById("kpi-loc-shares");
  if (!listEl) return;
  try {
    const rules = await fetchLocationSharesFromSupabase();
    if (kpiShares) kpiShares.textContent = String(rules.length);
    if (!rules.length) {
      listEl.innerHTML = `<div style="padding:8px 0;color:#64748b">No active user-to-user live location shares yet.</div>`;
      return;
    }
    listEl.innerHTML = rules.map((r) => `
      <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid #e2e8f0;gap:10px;flex-wrap:wrap">
        <div>
          <strong>${escapeHtml(r.subject_name || r.subject_uid)}</strong>
          <span style="color:#64748b"> → </span>
          <span style="background:#e6f8f7;color:#0b4447;padding:2px 8px;border-radius:99px;font-weight:700;font-size:11.5px">${escapeHtml(r.viewer_name || r.viewer_scope)}</span>
        </div>
        <button type="button" class="btn btn-sm btn-danger" data-revoke-share="${escapeHtml(r.id)}">Revoke</button>
      </div>
    `).join("");
    listEl.querySelectorAll("[data-revoke-share]").forEach((btn) => {
      btn.onclick = async () => {
        try {
          beginBgSync("Revoking share…");
          await deleteLocationShareFromSupabase(btn.dataset.revokeShare);
          showToast("Location share revoked.", "success");
          await loadShareRules();
          endBgSync("Share revoked");
        } catch (err) {
          endBgSync("Error", true);
          showToast(err.message, "error");
        }
      };
    });
  } catch (err) {
    if (kpiShares) kpiShares.textContent = "—";
    listEl.textContent = `Could not load shares: ${err.message}`;
  }
}

// Mount UI + map + cached rows + Supabase background fetch immediately while auth verifies in parallel
bindEvents();
initMapSafe();
hydrateFromCache();
loadLocations({ forceFit: false });
loadShareRules();

requireOwnerSession()
  .then(async (user) => {
    ownerUidCurrent = user.uid;
    ownerVerified = true;
    renderShell("Location Tracking", user.email);
    beginBgSync("Syncing profiles…");
    try {
      await loadFirestoreProfiles();
      endBgSync();
    } catch (e) {
      endBgSync("Profiles partial", true);
      showPageError(`Firestore profiles warning: ${e?.message || "unavailable"}`);
    }
    clearInterval(autoTimer);
    const autoMs = Number(document.getElementById("loc-auto")?.value ?? 30000);
    if (autoMs > 0) autoTimer = setInterval(() => loadLocations({ forceFit: false }), autoMs);
  })
  .catch((err) => {
    endBgSync("Auth error", true);
    showPageError(`Session verification error: ${err?.message || "Please sign in again."}`);
  });
