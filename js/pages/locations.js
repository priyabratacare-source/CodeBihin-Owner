import { requireOwnerSession } from "../auth-guard.js";
import { renderShell, escapeHtml } from "../layout.js";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "../supabase-config.js";

let map = null;
let markersLayer = null;

async function loadLocations() {
  const listEl = document.getElementById("loc-list");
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
    if (!Array.isArray(rows) || !rows.length) {
      listEl.innerHTML = "No user locations recorded yet. Enable <strong>CodeBihin Internal Location System</strong> in System Settings.";
      return;
    }
    markersLayer.clearLayers();
    const bounds = [];
    listEl.innerHTML = rows.map((r) => {
      const lat = Number(r.latitude);
      const lon = Number(r.longitude);
      if (!Number.isNaN(lat) && !Number.isNaN(lon)) {
        bounds.push([lat, lon]);
        L.marker([lat, lon])
          .addTo(markersLayer)
          .bindPopup(`<strong>${escapeHtml(r.display_name || r.user_id)}</strong><br/>${lat.toFixed(5)}, ${lon.toFixed(5)}`);
      }
      return `<div style="padding:8px 0;border-bottom:1px solid #e2e8f0;display:flex;justify-content:space-between;gap:10px">
        <span><strong>${escapeHtml(r.display_name || r.user_id)}</strong></span>
        <span>${lat.toFixed(5)}, ${lon.toFixed(5)} • ${new Date(r.updated_at).toLocaleString()}</span>
      </div>`;
    }).join("");
    if (bounds.length) map.fitBounds(bounds, { padding: [30, 30], maxZoom: 14 });
  } catch (e) {
    listEl.textContent = "Failed to load locations: " + e.message;
  }
}

requireOwnerSession().then((session) => {
  renderShell("Live Users Map", session.user.email);
  map = L.map("map").setView([20.5937, 78.9629], 5);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "© OpenStreetMap",
  }).addTo(map);
  markersLayer = L.layerGroup().addTo(map);
  document.getElementById("btn-refresh-map").onclick = loadLocations;
  loadLocations();
});
