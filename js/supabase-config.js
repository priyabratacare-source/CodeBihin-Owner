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

const SUPA_JSON_HEADERS = {
  apikey: SUPABASE_PUBLISHABLE_KEY,
  Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}`,
  "Content-Type": "application/json",
};

/**
 * Mirrors an Owner-sent notification to Supabase `public.owner_notifications`
 * so the Android background service delivers it using the exact same reliable
 * HTTPS polling logic as Walkie-Talkie (works even when the app is closed).
 */
export async function mirrorOwnerNotificationToSupabase({
  id,
  title,
  body,
  targetType = "ALL",
  targetUid = "",
  priority = "normal",
  kind = "ALERT",
  releaseVersion = "",
  changesCount = 0,
  apkUrl = "",
  apkVersionCode = 0,
  sentAtMs = Date.now(),
}) {
  const safeApkUrl = String(apkUrl || "").trim().startsWith("https://") ? String(apkUrl).trim().slice(0, 2000) : "";
  const payload = {
    id: String(id || `ntf_${Date.now()}`).slice(0, 128),
    title: String(title || "CodeBihin Alert").trim().slice(0, 140),
    body: String(body || "").trim().slice(0, 1500) || "Open CodeBihin to view details.",
    target_type: targetType === "USER" ? "USER" : "ALL",
    target_uid: targetType === "USER" ? String(targetUid || "").slice(0, 128) : "",
    priority: priority === "high" ? "high" : "normal",
    kind: ["ALERT", "UPDATE", "ANNOUNCEMENT"].includes(kind) ? kind : "ALERT",
    release_version: String(releaseVersion || "").slice(0, 64),
    changes_count: Math.max(0, Math.min(500, Number(changesCount) || 0)),
    apk_url: safeApkUrl,
    apk_version_code: Math.max(0, Number(apkVersionCode) || 0),
    sent_at_ms: Number(sentAtMs) || Date.now(),
  };
  const res = await fetch(`${SUPABASE_URL}/rest/v1/owner_notifications?on_conflict=id`, {
    method: "POST",
    headers: { ...SUPA_JSON_HEADERS, Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Supabase notification mirror failed (HTTP ${res.status}): ${errText.slice(0, 160)}`);
  }
  return true;
}

export async function deleteOwnerNotificationFromSupabase(id) {
  if (!id) return;
  await fetch(`${SUPABASE_URL}/rest/v1/owner_notifications?id=eq.${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}` },
  }).catch(() => {});
}

export async function publishAppReleaseToSupabase({
  id,
  versionLabel,
  releaseSeq = Date.now(),
  changesCount = 1,
  changeSummary = "",
  changedParts = [],
  configSnapshot = {},
  screensSnapshot = [],
  apkUrl = "",
  apkVersionCode = 0,
  mandatory = false,
  publishedAtMs = Date.now(),
}) {
  const safeApkUrl = String(apkUrl || "").trim().startsWith("https://") ? String(apkUrl).trim().slice(0, 2000) : "";
  const payload = {
    id: String(id || `rel_${releaseSeq}`).slice(0, 128),
    version_label: String(versionLabel || "v2.8.0-live").trim().slice(0, 64),
    release_seq: Number(releaseSeq) || Date.now(),
    changes_count: Math.max(1, Math.min(500, Number(changesCount) || 1)),
    change_summary: String(changeSummary || "").trim().slice(0, 2000),
    changed_parts: Array.isArray(changedParts) ? changedParts.slice(0, 30) : [],
    config_snapshot: configSnapshot && typeof configSnapshot === "object" ? configSnapshot : {},
    screens_snapshot: Array.isArray(screensSnapshot) ? screensSnapshot.slice(0, 30) : [],
    apk_url: safeApkUrl,
    apk_version_code: Math.max(0, Number(apkVersionCode) || 0),
    mandatory: Boolean(mandatory),
    published_at_ms: Number(publishedAtMs) || Date.now(),
  };
  const res = await fetch(`${SUPABASE_URL}/rest/v1/app_releases?on_conflict=id`, {
    method: "POST",
    headers: { ...SUPA_JSON_HEADERS, Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Supabase release publish failed (HTTP ${res.status}): ${errText.slice(0, 160)}`);
  }
  return payload;
}

export async function fetchAppReleasesFromSupabase(limit = 20) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/app_releases?order=release_seq.desc&limit=${limit}`, {
    headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}` },
  });
  if (!res.ok) return [];
  const data = await res.json().catch(() => []);
  return Array.isArray(data) ? data : [];
}
