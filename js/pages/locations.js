import { collection, getDocs } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db, requireOwnerSession } from "../auth-guard.js";
import { renderShell, escapeHtml, showToast } from "../layout.js";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "../supabase-config.js";

const CACHE_KEY = "cb_locations_cache_v1";
const OWNER_COORDS_KEY = "cb_owner_coords_v1";

let map = null;
let markersLayer = null;
let ownerMarker = null;
let ownerCoords = null;
let latestRows = [];
let userMap = new Map();
let autoTimer = null;

// HARD LOGIC: Always render sidebar menu & topbar immediately before async auth/network calls!
renderShell("Location Tracking", sessionStorage.getItem("cb_owner_email") || "Verifying owner…", { skipBadges: true });

function setLoadStatus(text) {
  const msEl = document.getElementById("loc-load-ms");
  if (msEl) msEl.textContent = text;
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
  if (!window.L) {
    mapEl.innerHTML = `<div style="padding:20px;text-align:center">Map library failed to load (offline or blocked CDN). Device list below still works live.</div>`;
    return;
  }
  if (map) {
    map.invalidateSize();
    return;
  }
  mapEl.innerHTML = "";
  map = L.map("map").setView([20.5937, 78.9629], 5);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "© OpenStreetMap",
  }).addTo(map);
  markersLayer = L.layerGroup().addTo(map);
  setTimeout(() => { try { map?.invalidateSize(); } catch {} }, 250);
  if (ownerCoords) drawOwnerMarker();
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
  renderRows();
}

function renderRows() {
  const listEl = document.getElementById("loc-list");
  if (!listEl) return;
  const q = (document.getElementById("loc-search")?.value || "").trim().toLowerCase();
  const maxKm = Number(document.getElementById("loc-radius")?.value) || 0;
  const statusFilter = document.getElementById("loc-status-filter")?.value || "ALL";

  let enriched = latestRows.map((r) => {
    const u = userMap.get(r.user_id) || {};
    const lat = Number(r.latitude);
    const lon = Number(r.longitude);
    const hasCoords = r.latitude != null && r.longitude != null && !Number.isNaN(lat) && !Number.isNaN(lon);
    const distKm = ownerCoords && hasCoords
      ? haversineKm(ownerCoords.lat, ownerCoords.lon, lat, lon)
      : null;
    return {
      ...r,
      display_name: r.display_name || u.displayName || u.email || r.user_id,
      email: u.email || "",
      online: u.online === true,
      device_info: r.device_info || u.deviceInfo || "",
      lat,
      lon,
      hasCoords,
      distKm,
    };
  });

  if (statusFilter === "ONLINE") enriched = enriched.filter((r) => r.online);
  if (statusFilter === "LOCATED") enriched = enriched.filter((r) => r.hasCoords);
  if (q) {
    enriched = enriched.filter((r) =>
      `${r.display_name} ${r.email} ${r.user_id} ${r.device_info}`.toLowerCase().includes(q)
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
  const bounds = [];
  if (ownerCoords) bounds.push([ownerCoords.lat, ownerCoords.lon]);

  if (!enriched.length) {
    listEl.innerHTML = `<div style="padding:14px 0;color:#64748b">No matching devices/users found yet. Enable <strong>CodeBihin Internal Location System</strong> in <a href="settings.html">System Settings</a> to collect device GPS pings.</div>`;
    return;
  }

  listEl.innerHTML = enriched.map((r) => {
    if (r.hasCoords && markersLayer && window.L) {
      bounds.push([r.lat, r.lon]);
      L.marker([r.lat, r.lon])
        .addTo(markersLayer)
        .bindPopup(
          `<strong>${escapeHtml(r.display_name)}</strong><br/>` +
          `${r.lat.toFixed(5)}, ${r.lon.toFixed(5)}` +
          (r.distKm != null ? `<br/>Distance from Owner: <b>${fmtDist(r.distKm)}</b>` : "") +
          `<br/><a href="https://maps.google.com/?q=${r.lat},${r.lon}" target="_blank" rel="noopener">Open in Google Maps</a>`
        );
    }
    const dot = r.online ? `<span style="color:#10b981;font-weight:700">● Online</span>` : `<span style="color:#94a3b8">○ Offline</span>`;
    const coordText = r.hasCoords ? `${r.lat.toFixed(5)}, ${r.lon.toFixed(5)}` : "No GPS ping yet";
    const mapLink = r.hasCoords
      ? ` • <a href="https://maps.google.com/?q=${r.lat},${r.lon}" target="_blank" rel="noopener" style="color:#0b4447;font-weight:600">Maps ↗</a>`
      : "";
    return `<div style="padding:10px 0;border-bottom:1px solid #e2e8f0;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
      <div>
        <strong>${escapeHtml(r.display_name)}</strong> ${dot}
        <div style="font-size:11.5px;color:#64748b">${escapeHtml(r.email || r.user_id)}${r.device_info ? ` • ${escapeHtml(r.device_info)}` : ""}</div>
      </div>
      <div style="text-align:right">
        ${r.distKm != null ? `<span style="background:#e6f8f7;color:#0b4447;padding:2px 8px;border-radius:99px;font-weight:700;font-size:11.5px">${fmtDist(r.distKm)} away</span>` : ""}
        <div style="font-size:11.5px;margin-top:2px">${coordText}${mapLink} • ${escapeHtml(formatTs(r))}</div>
      </div>
    </div>`;
  }).join("");

  if (bounds.length && map) {
    try { map.fitBounds(bounds, { padding: [30, 30], maxZoom: 14 }); } catch {}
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
    }
  } catch {}
}

async function loadLocations() {
  const t0 = performance.now();
  setLoadStatus("Syncing in background…");
  showPageError("");

  const [locOutcome, usersOutcome] = await Promise.allSettled([
    fetch(`${SUPABASE_URL}/rest/v1/live_locations?room_id=eq.internal_map&order=updated_at_ms.desc`, {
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
    getDocs(collection(db, "publicProfiles")),
  ]);

  const errors = [];
  if (usersOutcome.status === "fulfilled" && usersOutcome.value) {
    userMap = new Map();
    usersOutcome.value.docs.forEach((d) => userMap.set(d.id, d.data()));
  } else if (usersOutcome.status === "rejected") {
    errors.push(`Firestore profiles: ${usersOutcome.reason?.message || "unavailable"}`);
  }

  const locByUid = new Map();
  if (locOutcome.status === "fulfilled" && Array.isArray(locOutcome.value)) {
    locOutcome.value.forEach((r) => locByUid.set(r.user_id, r));
  } else if (locOutcome.status === "rejected") {
    errors.push(locOutcome.reason?.message || "Supabase locations unavailable");
  }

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

  renderRows();
  if (errors.length) showPageError(`Background sync partial warning: ${errors.join(" | ")}`);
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
  bind("btn-refresh-map", "onclick", loadLocations);
  bind("btn-export-csv", "onclick", exportCsv);
  bind("loc-search", "oninput", renderRows);
  bind("loc-radius", "onchange", renderRows);
  bind("loc-status-filter", "onchange", renderRows);
  bind("loc-auto", "onchange", (e) => {
    clearInterval(autoTimer);
    const ms = Number(e.target.value);
    if (ms > 0) autoTimer = setInterval(loadLocations, ms);
  });
}

// Mount UI + map + cached rows immediately while auth verifies in parallel
bindEvents();
initMapSafe();
hydrateFromCache();

requireOwnerSession()
  .then((user) => {
    // FIXED: requireOwnerSession() returns Firebase User directly (not { user })
    renderShell("Location Tracking", user.email);
    loadLocations();
    autoTimer = setInterval(loadLocations, 30000);
  })
  .catch((err) => {
    showPageError(`Session verification error: ${err?.message || "Please sign in again."}`);
  });
