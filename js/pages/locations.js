import { requireOwnerSession } from "../auth-guard.js";
import { renderShell, escapeHtml, showToast } from "../layout.js";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "../supabase-config.js";

let map = null;
let markersLayer = null;
let ownerMarker = null;
let ownerCoords = null; // { lat, lon }
let latestRows = [];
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
  if (km == null) return "—";
  return km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(2)} km`;
}

function renderRows() {
  const listEl = document.getElementById("loc-list");
  const q = document.getElementById("loc-search").value.trim().toLowerCase();
  const maxKm = Number(document.getElementById("loc-radius").value) || 0;

  let enriched = latestRows.map((r) => {
    const lat = Number(r.latitude);
    const lon = Number(r.longitude);
    const distKm = ownerCoords && !Number.isNaN(lat) && !Number.isNaN(lon)
      ? haversineKm(ownerCoords.lat, ownerCoords.lon, lat, lon)
      : null;
    return { ...r, lat, lon, distKm };
  });

  if (q) {
    enriched = enriched.filter((r) =>
      `${r.display_name || ""} ${r.user_id || ""} ${r.device_info || ""}`.toLowerCase().includes(q)
    );
  }
  if (maxKm > 0 && ownerCoords) {
    enriched = enriched.filter((r) => r.distKm != null && r.distKm <= maxKm);
  }
  if (ownerCoords) {
    enriched.sort((a, b) => (a.distKm ?? 999999) - (b.distKm ?? 999999));
  }

  document.getElementById("loc-count").textContent = String(enriched.length);
  markersLayer.clearLayers();
  const bounds = [];
  if (ownerCoords) bounds.push([ownerCoords.lat, ownerCoords.lon]);

  if (!enriched.length) {
    listEl.innerHTML = "No matching devices/users found.";
    return;
  }

  listEl.innerHTML = enriched.map((r) => {
    if (!Number.isNaN(r.lat) && !Number.isNaN(r.lon)) {
      bounds.push([r.lat, r.lon]);
      L.marker([r.lat, r.lon])
        .addTo(markersLayer)
        .bindPopup(
          `<strong>${escapeHtml(r.display_name || r.user_id)}</strong><br/>` +
          `${r.lat.toFixed(5)}, ${r.lon.toFixed(5)}` +
          (r.distKm != null ? `<br/>Distance from Owner: <b>${fmtDist(r.distKm)}</b>` : "")
        );
    }
    return `<div style="padding:10px 0;border-bottom:1px solid #e2e8f0;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
      <div>
        <strong>${escapeHtml(r.display_name || r.user_id)}</strong>
        <div style="font-size:11.5px;color:#64748b">UID: ${escapeHtml(r.user_id)} ${r.device_info ? `• ${escapeHtml(r.device_info)}` : ""}</div>
      </div>
      <div style="text-align:right">
        ${r.distKm != null ? `<span style="background:#e6f8f7;color:#0b4447;padding:2px 8px;border-radius:99px;font-weight:700;font-size:11.5px">${fmtDist(r.distKm)} away</span>` : ""}
        <div style="font-size:11.5px;margin-top:2px">${r.lat.toFixed(5)}, ${r.lon.toFixed(5)} • ${new Date(r.updated_at).toLocaleString()}</div>
      </div>
    </div>`;
  }).join("");

  if (bounds.length) map.fitBounds(bounds, { padding: [30, 30], maxZoom: 14 });
}

async function loadLocations() {
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/live_locations?room_id=eq.internal_map&order=updated_at.desc`,
      {
        headers: {
          apikey: SUPABASE_PUBLISHABLE_KEY,
          Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}`,
        },
      }
    );
    const rows = await res.json();
    latestRows = Array.isArray(rows) ? rows : [];
    renderRows();
  } catch (e) {
    document.getElementById("loc-list").textContent = "Failed to load locations: " + e.message;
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
        `Owner: <strong>${ownerCoords.lat.toFixed(4)}, ${ownerCoords.lon.toFixed(4)}</strong>`;
      if (ownerMarker) map.removeLayer(ownerMarker);
      ownerMarker = L.circleMarker([ownerCoords.lat, ownerCoords.lon], {
        radius: 10,
        color: "#0b4447",
        fillColor: "#19b5af",
        fillOpacity: 0.9,
      }).addTo(map).bindPopup("<strong>You (Owner)</strong>").openPopup();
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
    const d = ownerCoords ? haversineKm(ownerCoords.lat, ownerCoords.lon, lat, lon).toFixed(3) : "";
    return `"${r.user_id}","${(r.display_name || "").replace(/"/g, '""')}",${lat},${lon},${d},"${r.updated_at}"`;
  }).join("\n");
  const blob = new Blob([header + body], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `codebihin-locations-${Date.now()}.csv`;
  a.click();
}

requireOwnerSession().then((session) => {
  renderShell("Location Tracking & Tools", session.user.email);
  map = L.map("map").setView([20.5937, 78.9629], 5);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "© OpenStreetMap",
  }).addTo(map);
  markersLayer = L.layerGroup().addTo(map);

  document.getElementById("btn-my-loc").onclick = setOwnerLocation;
  document.getElementById("btn-refresh-map").onclick = loadLocations;
  document.getElementById("btn-export-csv").onclick = exportCsv;
  document.getElementById("loc-search").oninput = renderRows;
  document.getElementById("loc-radius").onchange = renderRows;
  document.getElementById("loc-auto").onchange = (e) => {
    clearInterval(autoTimer);
    const ms = Number(e.target.value);
    if (ms > 0) autoTimer = setInterval(loadLocations, ms);
  };
  autoTimer = setInterval(loadLocations, 30000);
  loadLocations();
});
