import { collection, getDocs } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db, requireOwnerSession } from "../auth-guard.js";
import { renderShell, escapeHtml, showToast } from "../layout.js";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, uploadToSupabase } from "../supabase-config.js";

const HEADERS = {
  apikey: SUPABASE_PUBLISHABLE_KEY,
  Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}`,
};

let ownerUser = null;
let allClips = [];
let directory = [];
let filterMode = "ALL";
let seenClipIds = new Set();
let primed = false;
let audioUnlocked = false;

let mediaRecorder = null;
let recordedChunks = [];
let isRecording = false;
let recordStartMs = 0;
let recordTimer = null;

// Hard-lock visible menu immediately before async auth finishes
renderShell("Walkie-Talkie Control", sessionStorage.getItem("cb_owner_email") || "Verifying owner…", { skipBadges: true });

function getTarget() {
  const t = document.getElementById("wk-target-type").value;
  if (t === "ALL") return { targetType: "ALL", targetUid: "ALL", targetName: "All Users", roomId: "control_room" };
  if (t === "ROOM") return { targetType: "ALL", targetUid: "ALL", targetName: "Control Room", roomId: "control_room" };
  const sel = document.getElementById("wk-target-user");
  const uid = sel.value;
  const name = sel.options[sel.selectedIndex]?.text || "User";
  return { targetType: "USER", targetUid: uid, targetName: name, roomId: "direct" };
}

async function upsertStatus({ isSpeaking, pingTargetUid = null, pingAtMs = null }) {
  if (!ownerUser) return;
  const tgt = getTarget();
  const body = {
    user_id: ownerUser.uid,
    display_name: "CodeBihin Owner",
    role: "OWNER",
    room_id: tgt.roomId,
    target_type: tgt.targetType,
    target_uid: tgt.targetUid,
    is_speaking: isSpeaking,
    updated_at_ms: Date.now(),
  };
  if (pingTargetUid != null) body.ping_target_uid = pingTargetUid;
  if (pingAtMs != null) body.ping_at_ms = pingAtMs;
  await fetch(`${SUPABASE_URL}/rest/v1/walkie_status?on_conflict=user_id`, {
    method: "POST",
    headers: { ...HEADERS, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(body),
  }).catch(() => {});
}

function renderClips() {
  const el = document.getElementById("wk-clips-list");
  let list = allClips;
  if (filterMode === "OWNER") list = list.filter((c) => c.target_uid === "OWNER");
  if (filterMode === "ROOM") list = list.filter((c) => c.room_id === "control_room" || c.target_uid === "ALL");
  if (filterMode === "DIRECT") list = list.filter((c) => c.target_type === "USER");

  document.getElementById("wk-count").textContent = String(list.length);
  if (!list.length) {
    el.innerHTML = `<div style="padding:18px 0">No voice transmissions yet in this filter.</div>`;
    return;
  }

  el.innerHTML = list.map((c) => {
    const isOwner = c.sender_role === "OWNER";
    const badge = isOwner
      ? `<span style="background:#0b4447;color:#fff;font-size:10px;padding:2px 7px;border-radius:99px;font-weight:700">OWNER</span>`
      : `<span style="background:#e6f8f7;color:#0b4447;font-size:10px;padding:2px 7px;border-radius:99px;font-weight:700">USER</span>`;
    const dur = Math.max(1, Math.round((Number(c.duration_ms) || 1000) / 1000));
    const ts = c.created_at_ms ? new Date(Number(c.created_at_ms)).toLocaleString() : "";
    return `
      <div class="clip-row">
        <div style="min-width:200px;flex:1">
          <div style="font-weight:700;color:#0f172a;display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            ${badge} ${escapeHtml(c.sender_name || c.sender_uid)} <span style="color:#64748b">→</span> ${escapeHtml(c.target_name || c.target_uid)}
          </div>
          <div style="font-size:11.5px;color:#64748b;margin-top:2px">${dur}s • ${escapeHtml(ts)}</div>
        </div>
        <audio controls preload="none" src="${escapeHtml(c.audio_url)}" style="height:34px;max-width:240px"></audio>
        <button class="btn btn-sm btn-danger" data-del="${escapeHtml(c.id)}">Delete</button>
      </div>
    `;
  }).join("");

  el.querySelectorAll("[data-del]").forEach((btn) => {
    btn.onclick = async () => {
      await fetch(`${SUPABASE_URL}/rest/v1/walkie_clips?id=eq.${encodeURIComponent(btn.dataset.del)}`, {
        method: "DELETE",
        headers: HEADERS,
      });
      allClips = allClips.filter((x) => x.id !== btn.dataset.del);
      renderClips();
    };
  });
}

async function pollLive() {
  try {
    const [stRes, clRes] = await Promise.all([
      fetch(`${SUPABASE_URL}/rest/v1/walkie_status?order=updated_at_ms.desc&limit=30`, { headers: HEADERS }).then((r) => r.json()).catch(() => []),
      fetch(`${SUPABASE_URL}/rest/v1/walkie_clips?order=created_at_ms.desc&limit=50`, { headers: HEADERS }).then((r) => r.json()).catch(() => []),
    ]);

    const now = Date.now();
    const speakers = Array.isArray(stRes)
      ? stRes.filter((s) => s.is_speaking && (now - Number(s.updated_at_ms || 0)) < 15000)
      : [];
    const banner = document.getElementById("live-speaker-banner");
    if (speakers.length) {
      const sp = speakers[0];
      document.getElementById("live-speaker-text").textContent =
        `LIVE SPEAKING: ${sp.display_name || sp.user_id} (${sp.role}) → ${sp.target_uid}`;
      banner.classList.add("show");
    } else {
      banner.classList.remove("show");
    }

    if (Array.isArray(clRes)) {
      if (!primed) {
        seenClipIds = new Set(clRes.map((c) => c.id));
        primed = true;
      } else {
        const auto = document.getElementById("wk-autoplay").checked;
        const fresh = clRes.find((c) => !seenClipIds.has(c.id) && c.sender_uid !== ownerUser?.uid);
        if (fresh && auto && audioUnlocked) {
          const a = new Audio(fresh.audio_url);
          a.play().catch(() => {});
          showToast(`Playing live voice from ${fresh.sender_name || "User"}`, "success");
        }
        seenClipIds = new Set(clRes.map((c) => c.id));
      }
      allClips = clRes;
      renderClips();
    }
  } catch (e) {
    console.warn("walkie poll:", e.message);
  }
}

async function togglePtt() {
  const btn = document.getElementById("btn-ptt");
  const statusEl = document.getElementById("ptt-status");
  if (!isRecording) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : (MediaRecorder.isTypeSupported("audio/mp4") ? "audio/mp4" : "");
      recordedChunks = [];
      mediaRecorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      mediaRecorder.ondataavailable = (ev) => { if (ev.data.size > 0) recordedChunks.push(ev.data); };
      mediaRecorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const durationMs = Math.max(300, Date.now() - recordStartMs);
        await upsertStatus({ isSpeaking: false });
        if (!recordedChunks.length) { statusEl.textContent = "Recording too short."; return; }
        const ext = (mediaRecorder.mimeType || "").includes("mp4") ? "m4a" : "webm";
        const file = new File([new Blob(recordedChunks, { type: mediaRecorder.mimeType || "audio/webm" })], `owner_ptt_${Date.now()}.${ext}`, { type: mediaRecorder.mimeType || "audio/webm" });
        const tgt = getTarget();
        statusEl.textContent = "Uploading voice…";
        try {
          const up = await uploadToSupabase("chat-media", `walkie/${tgt.roomId}`, file);
          const ins = await fetch(`${SUPABASE_URL}/rest/v1/walkie_clips`, {
            method: "POST",
            headers: { ...HEADERS, "Content-Type": "application/json", Prefer: "return=minimal" },
            body: JSON.stringify({
              room_id: tgt.roomId,
              sender_uid: ownerUser.uid,
              sender_name: "CodeBihin Owner",
              sender_role: "OWNER",
              target_type: tgt.targetType,
              target_uid: tgt.targetUid,
              target_name: tgt.targetName,
              audio_url: up.publicUrl,
              duration_ms: durationMs,
              created_at_ms: Date.now(),
            }),
          });
          if (!ins.ok) throw new Error(`HTTP ${ins.status}`);
          statusEl.textContent = `✓ Sent to ${tgt.targetName}!`;
          pollLive();
        } catch (err) {
          statusEl.textContent = `Error: ${err.message}`;
        }
      };
      recordStartMs = Date.now();
      isRecording = true;
      mediaRecorder.start();
      btn.classList.add("live");
      document.getElementById("ptt-label").textContent = "STOP & SEND";
      document.getElementById("ptt-icon").textContent = "⏹️";
      statusEl.textContent = `🔴 Live transmitting to ${getTarget().targetName}…`;
      recordTimer = setInterval(() => {
        const s = Math.floor((Date.now() - recordStartMs) / 1000);
        document.getElementById("ptt-timer").textContent = `${s}s`;
      }, 500);
      await upsertStatus({ isSpeaking: true });
    } catch (err) {
      statusEl.textContent = `Microphone error: ${err.message}`;
      showToast("Allow microphone access in your browser.", "error");
    }
  } else {
    isRecording = false;
    clearInterval(recordTimer);
    document.getElementById("ptt-timer").textContent = "";
    btn.classList.remove("live");
    document.getElementById("ptt-label").textContent = "TAP TO SPEAK";
    document.getElementById("ptt-icon").textContent = "🎙️";
    try { mediaRecorder?.stop(); } catch {}
  }
}

document.getElementById("btn-unlock-audio").onclick = () => {
  audioUnlocked = true;
  document.getElementById("btn-unlock-audio").textContent = "🔊 Live Audio Enabled";
  showToast("Auto-play enabled! You will hear users speaking live.", "success");
};
document.getElementById("btn-refresh-wk").onclick = pollLive;
document.getElementById("btn-ptt").onclick = togglePtt;
document.getElementById("wk-target-type").onchange = (e) => {
  document.getElementById("wk-user-wrap").style.display = e.target.value === "USER" ? "block" : "none";
};
document.getElementById("btn-ping-user").onclick = async () => {
  const tgt = getTarget();
  await upsertStatus({ isSpeaking: false, pingTargetUid: tgt.targetUid, pingAtMs: Date.now() });
  showToast(`Connect alert sent to ${tgt.targetName}!`, "success");
};
document.querySelectorAll(".tab-pill").forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll(".tab-pill").forEach((x) => x.classList.remove("active"));
    b.classList.add("active");
    filterMode = b.dataset.f;
    renderClips();
  };
});

requireOwnerSession().then(async (user) => {
  ownerUser = user;
  renderShell("Walkie-Talkie Control", user.email);
  try {
    const snap = await getDocs(collection(db, "publicProfiles"));
    directory = snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
    document.getElementById("wk-target-user").innerHTML = directory
      .map((u) => `<option value="${escapeHtml(u.uid)}">${escapeHtml(u.displayName || u.email || u.uid)}</option>`)
      .join("");
  } catch {}
  await pollLive();
  setInterval(pollLive, 2500);
});
