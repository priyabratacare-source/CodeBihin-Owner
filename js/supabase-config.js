/**
 * Public Supabase configuration for CodeBihin media, files, profile pics, and live location.
 *
 * SECURITY NOTE:
 * Uses ONLY the public publishable key (never service_role / secret key).
 */
export const SUPABASE_URL = "https://wfjwiezwzidjuggetowf.supabase.co";
export const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_76hxPZ2HxDJuQbRMiYJp1Q_7OxP3DCv";

export async function uploadToSupabase(bucket, folder, file) {
  const safeName = String(file?.name || "file.bin").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80);
  const token = Math.random().toString(36).slice(2, 10);
  const path = `${String(folder).replace(/^\/+|\/+$/g, "")}/${token}_${safeName}`;
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${bucket}/${path}`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}`,
      "Content-Type": file.type || "application/octet-stream",
      "x-upsert": "true",
    },
    body: file,
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Upload failed (HTTP ${res.status}): ${errText.slice(0, 160)}`);
  }
  return {
    path,
    publicUrl: `${SUPABASE_URL}/storage/v1/object/public/${bucket}/${path}`,
    name: safeName,
    size: file.size || 0,
  };
}

export async function upsertLiveLocation({ roomId, userId, displayName, latitude, longitude, durationMinutes = 30 }) {
  const now = Date.now();
  const res = await fetch(`${SUPABASE_URL}/rest/v1/live_locations?on_conflict=room_id,user_id`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates,return=minimal",
    },
    body: JSON.stringify({
      room_id: roomId,
      user_id: userId,
      display_name: String(displayName || "User").slice(0, 80),
      latitude,
      longitude,
      is_active: true,
      expires_at_ms: now + durationMinutes * 60000,
      updated_at_ms: now,
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Live location sync failed (HTTP ${res.status}): ${errText.slice(0, 160)}`);
  }
}
