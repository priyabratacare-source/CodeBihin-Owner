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
  status = "PUBLISHED",
  fileSizeBytes = 0,
  sha256 = "",
  source = "OWNER",
}) {
  const safeApkUrl = String(apkUrl || "").trim().startsWith("https://") ? String(apkUrl).trim().slice(0, 2000) : "";
  const payload = {
    id: String(id || `rel_${releaseSeq}`).slice(0, 128),
    version_label: String(versionLabel || "v2.8.2").trim().slice(0, 64),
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
    status: status === "READY" ? "READY" : "PUBLISHED",
    file_size_bytes: Math.max(0, Number(fileSizeBytes) || 0),
    sha256: String(sha256 || "").trim().slice(0, 128),
    source: String(source || "OWNER").trim().slice(0, 40),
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

export async function triggerReadyReleaseInSupabase(id, mandatoryOverride = null) {
  if (!id) throw new Error("Missing release id");
  const now = Date.now();
  const body = {
    status: "PUBLISHED",
    release_seq: now,
    published_at_ms: now,
  };
  if (typeof mandatoryOverride === "boolean") body.mandatory = mandatoryOverride;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/app_releases?id=eq.${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { ...SUPA_JSON_HEADERS, Prefer: "return=representation" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Could not trigger release (HTTP ${res.status}): ${errText.slice(0, 140)}`);
  }
  const rows = await res.json().catch(() => []);
  return Array.isArray(rows) && rows[0] ? rows[0] : null;
}

export async function fetchLocationSharesFromSupabase() {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/location_shares?enabled=eq.true&order=updated_at_ms.desc&limit=100`, {
    headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}` },
  });
  if (!res.ok) return [];
  const d = await res.json().catch(() => []);
  return Array.isArray(d) ? d : [];
}

export async function upsertLocationShareInSupabase({ subjectUid, subjectName, viewerScope, viewerUid, viewerName, sharedByUid }) {
  const now = Date.now();
  const id = viewerScope === "ALL" ? `${subjectUid}_ALL` : `${subjectUid}_${viewerUid}`;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/location_shares?on_conflict=id`, {
    method: "POST",
    headers: { ...SUPA_JSON_HEADERS, Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({
      id,
      subject_uid: subjectUid,
      subject_name: String(subjectName || subjectUid).slice(0, 100),
      viewer_scope: viewerScope === "ALL" ? "ALL" : "USER",
      viewer_uid: viewerScope === "ALL" ? "" : viewerUid,
      viewer_name: viewerScope === "ALL" ? "All Users" : String(viewerName || viewerUid).slice(0, 100),
      enabled: true,
      shared_by_uid: sharedByUid || "",
      created_at_ms: now,
      updated_at_ms: now,
    }),
  });
  if (!res.ok) throw new Error(`Location share save failed (HTTP ${res.status})`);
}

export async function deleteLocationShareFromSupabase(id) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/location_shares?id=eq.${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}` },
  });
  if (!res.ok) throw new Error(`Revoke failed (HTTP ${res.status})`);
}

export async function triggerEmergencyAlertInSupabase({ senderUid, senderName, latitude = null, longitude = null }) {
  const now = Date.now();
  const locText = latitude != null && longitude != null ? ` Location: https://maps.google.com/?q=${latitude},${longitude}` : "";
  const msg = `Emergency SOS triggered by ${senderName || senderUid}!${locText}`;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/emergency_alerts`, {
    method: "POST",
    headers: { ...SUPA_JSON_HEADERS, Prefer: "return=minimal" },
    body: JSON.stringify({
      sender_uid: senderUid,
      sender_name: String(senderName || senderUid).slice(0, 100),
      message: msg.slice(0, 400),
      latitude,
      longitude,
      created_at_ms: now,
      resolved: false,
    }),
  });
  if (!res.ok) throw new Error(`Emergency alert failed (HTTP ${res.status})`);
  // Also mirror into owner_notifications for closed Android apps
  await fetch(`${SUPABASE_URL}/rest/v1/owner_notifications?on_conflict=id`, {
    method: "POST",
    headers: { ...SUPA_JSON_HEADERS, Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({
      id: `emg_${now}_${String(senderUid).slice(0, 6)}`,
      title: `🚨 EMERGENCY ALERT • ${String(senderName || "User").slice(0, 80)}`,
      body: msg.slice(0, 500),
      target_type: "ALL",
      target_uid: "",
      priority: "high",
      kind: "EMERGENCY",
      sent_at_ms: now,
    }),
  }).catch(() => {});
}

export async function fetchAppReleasesFromSupabase(limit = 20) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/app_releases?order=release_seq.desc&limit=${limit}`, {
    headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}` },
  });
  if (!res.ok) return [];
  const data = await res.json().catch(() => []);
  return Array.isArray(data) ? data : [];
}

/**
 * Converts Google Drive view/open links into direct HTTPS download links so
 * Android DownloadManager saves the actual APK binary instead of an HTML page.
 */
export function normalizeDirectApkUrl(rawUrl) {
  const s = String(rawUrl || "").trim();
  if (!s) return "";
  const m1 = s.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (m1) return `https://drive.google.com/uc?export=download&id=${m1[1]}`;
  const m2 = s.match(/drive\.google\.com\/open\?id=([a-zA-Z0-9_-]+)/);
  if (m2) return `https://drive.google.com/uc?export=download&id=${m2[1]}`;
  return s;
}

export async function mirrorPlatformFlagsToSupabase(flags) {
  const payload = {
    id: "global",
    internal_location_tracking: flags.internalLocationTracking === true,
    screenshot_protection: flags.screenshotProtection === true,
    walkie_enabled: flags.walkieEnabled !== false,
    calling_enabled: flags.callingEnabled !== false,
    live_location_enabled: flags.liveLocationEnabled !== false,
    media_sharing_enabled: flags.mediaSharingEnabled !== false,
    messaging_enabled: flags.messagingEnabled !== false,
    maintenance_mode: flags.maintenanceMode === true,
    maintenance_message: String(flags.maintenanceMessage || "").trim().slice(0, 500),
    app_notice: String(flags.appNotice || "").trim().slice(0, 500),
    updated_at_ms: Date.now(),
  };
  const res = await fetch(`${SUPABASE_URL}/rest/v1/platform_flags?on_conflict=id`, {
    method: "POST",
    headers: { ...SUPA_JSON_HEADERS, Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Supabase platform_flags sync failed (HTTP ${res.status}): ${errText.slice(0, 140)}`);
  }
}

export async function fetchAppDevicesFromSupabase(limit = 200) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/app_devices?order=updated_at_ms.desc&limit=${limit}`, {
    headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}` },
  });
  if (!res.ok) return [];
  const data = await res.json().catch(() => []);
  return Array.isArray(data) ? data : [];
}
