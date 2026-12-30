import { collection, getDocs } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db, requireOwnerSession } from "../auth-guard.js";
import { renderShell, escapeHtml, showToast } from "../layout.js";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "../supabase-config.js";

let map = null;
let markersLayer = null;
let ownerMarker = null;
let ownerCoords = null;
let latestRows = [];
let userMap = new Map();
let autoTimer = null;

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

function renderRows() {
  const listEl = document.getElementById("loc-list");
  const q = document.getElementById("loc-search").value.trim().toLowerCase();
  const maxKm = Number(document.getElementById("loc-radius").value) || 0;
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
  if (maxKm > 0 && ownerCoords) {
    enriched = enriched.filter((r) => r.distKm != null && r.distKm <= maxKm);
  }
  if (ownerCoords) {
    enriched.sort((a, b) => (a.distKm ?? 999999) - (b.distKm ?? 999999));
  }

  document.getElementById("loc-count").textContent = String(enriched.length);
  if (markersLayer) markersLayer.clearLayers();
  const bounds = [];
  if (ownerCoords) bounds.push([ownerCoords.lat, ownerCoords.lon]);

  if (!enriched.length) {
    listEl.innerHTML = "No matching devices/users found.";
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
          (r.distKm != null ? `<br/>Distance: <b>${fmtDist(r.distKm)}</b>` : "")
        );
    }
    const dot = r.online ? `<span style="color:#10b981">● Online</span>` : `<span style="color:#94a3b8">○ Offline</span>`;
    const coordText = r.hasCoords ? `${r.lat.toFixed(5)}, ${r.lon.toFixed(5)}` : "No GPS yet";
    const timeText = r.updated_at ? new Date(r.updated_at).toLocaleString() : "—";
    return `<div style="padding:10px 0;border-bottom:1px solid #e2e8f0;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
      <div>
        <strong>${escapeHtml(r.display_name)}</strong> ${dot}
        <div style="font-size:11.5px;color:#64748b">${escapeHtml(r.email || r.user_id)} ${r.device_info ? `• ${escapeHtml(r.device_info)}` : ""}</div>
      </div>
      <div style="text-align:right">
        ${r.distKm != null ? `<span style="background:#e6f8f7;color:#0b4447;padding:2px 8px;border-radius:99px;font-weight:700;font-size:11.5px">${fmtDist(r.distKm)} away</span>` : ""}
        <div style="font-size:11.5px;margin-top:2px">${coordText} • ${timeText}</div>
      </div>
    </div>`;
  }).join("");

  if (bounds.length && map) map.fitBounds(bounds, { padding: [30, 30], maxZoom: 14 });
}

async function loadLocations() {
  const t0 = performance.now();
  const msEl = document.getElementById("loc-load-ms");
  if (msEl) msEl.textContent = "Syncing…";
  try {
    const [locRes, usersSnap] = await Promise.all([
      fetch(`${SUPABASE_URL}/rest/v1/live_locations?room_id=eq.internal_map&order=updated_at.desc`, {
        headers: {
          apikey: SUPABASE_PUBLISHABLE_KEY,
          Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}`,
        },
      }).then((r) => r.json()).catch(() => []),
      getDocs(collection(db, "publicProfiles")).catch(() => null),
    ]);

    userMap = new Map();
    if (usersSnap) {
      usersSnap.docs.forEach((d) => userMap.set(d.id, d.data()));
    }

    const locByUid = new Map();
    if (Array.isArray(locRes)) {
      locRes.forEach((r) => locByUid.set(r.user_id, r));
    }
    // Merge all users so devices without GPS yet also appear in side list
    userMap.forEach((u, uid) => {
      if (!locByUid.has(uid)) {
        locByUid.set(uid, { user_id: uid, display_name: u.displayName || uid, latitude: null, longitude: null, updated_at: null });
      }
    });

    latestRows = [...locByUid.values()];
    renderRows();
    if (msEl) msEl.textContent = `Loaded in ${Math.round(performance.now() - t0)} ms`;
  } catch (e) {
    document.getElementById("loc-list").textContent = "Failed to load locations: " + e.message;
    if (msEl) msEl.textContent = "Error";
  }
}

function setOwnerLocation() {
  if (!navigator.geolocation) {
    showToast("Geolocation is not supported by this browser.", "error");
    return;
  }
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      ownerCoords = { lat: pos.coords.latitude, lon: pos.coords.longitude };
      document.getElementById("owner-loc-pill").innerHTML =
        `Owner: <strong>${ownerCoords.lat.toFixed(4)}, ${ownerCoords.lon.toFixed(4)}</strong> • <span id="loc-load-ms">Ready</span>`;
      if (ownerMarker && map) map.removeLayer(ownerMarker);
      if (map && window.L) {
        ownerMarker = L.circleMarker([ownerCoords.lat, ownerCoords.lon], {
          radius: 10,
          color: "#0b4447",
          fillColor: "#19b5af",
          fillOpacity: 0.9,
        }).addTo(map).bindPopup("<strong>You (Owner)</strong>").openPopup();
      }
      renderRows();
      showToast("Owner location updated & distances calculated!", "success");
    },
    (err) => showToast("Location permission denied: " + err.message, "error"),
    { enableHighAccuracy: true, timeout: 10000 }
  );
}

function exportCsv() {
  const header = "user_id,display_name,latitude,longitude,distance_km,updated_at\n";
  const body = latestRows.map((r) => {
    const lat = Number(r.latitude), lon = Number(r.longitude);
    const has = r.latitude != null && r.longitude != null && !Number.isNaN(lat) && !Number.isNaN(lon);
    const d = ownerCoords && has ? haversineKm(ownerCoords.lat, ownerCoords.lon, lat, lon).toFixed(3) : "";
    return `"${r.user_id}","${(r.display_name || "").replace(/"/g, '""')}",${has ? lat : ""},${has ? lon : ""},${d},"${r.updated_at || ""}"`;
  }).join("\n");
  const blob = new Blob([header + body], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `codebihin-locations-${Date.now()}.csv`;
  a.click();
}

requireOwnerSession().then((session) => {
  renderShell("Location Tracking", session.user.email);
  if (window.L) {
    map = L.map("map").setView([20.5937, 78.9629], 5);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "© OpenStreetMap",
    }).addTo(map);
    markersLayer = L.layerGroup().addTo(map);
  }

  document.getElementById("btn-my-loc").onclick = setOwnerLocation;
  document.getElementById("btn-refresh-map").onclick = loadLocations;
  document.getElementById("btn-export-csv").onclick = exportCsv;
  document.getElementById("loc-search").oninput = renderRows;
  document.getElementById("loc-radius").onchange = renderRows;
  document.getElementById("loc-status-filter").onchange = renderRows;
  document.getElementById("loc-auto").onchange = (e) => {
    clearInterval(autoTimer);
    const ms = Number(e.target.value);
    if (ms > 0) autoTimer = setInterval(loadLocations, ms);
  };
  autoTimer = setInterval(loadLocations, 30000);
  loadLocations();
});
