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
let allStatuses = [];
let directory = [];
let filterMode = "ALL";
let seenClipIds = new Set();
let unreadClipIds = new Set();
let primed = false;
let audioUnlocked = false;
let lastAlertSpeakerUid = null;

// Hard-logic sequential audio playback queue (zero overlapping audio cutoffs)
let audioQueue = [];
let isPlayingQueue = false;
let currentAudio = null;
let currentPlayingClip = null;
let audioCtx = null;

let mediaRecorder = null;
let recordedChunks = [];
let isRecording = false;
let recordStartMs = 0;
let recordTimer = null;
let lastLiveSpeaker = null;

// Hard-lock visible menu immediately before async auth finishes
renderShell("Walkie-Talkie Control", sessionStorage.getItem("cb_owner_email") || "Verifying owner…", { skipBadges: true });

function playRadioChime(kind = "clip") {
  try {
    if (!audioUnlocked || !document.getElementById("wk-chime")?.checked) return;
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    const now = audioCtx.currentTime;
    const freqs = kind === "live" ? [880, 1175] : [660, 880];
    freqs.forEach((f, idx) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(f, now + idx * 0.09);
      gain.gain.setValueAtTime(0.08, now + idx * 0.09);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.09 + 0.14);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + idx * 0.09);
      osc.stop(now + idx * 0.09 + 0.15);
    });
  } catch {}
}

function selectSpecificTarget(uid, name = "") {
  if (!uid) return;
  const typeSel = document.getElementById("wk-target-type");
  const userSel = document.getElementById("wk-target-user");
  typeSel.value = "USER";
  document.getElementById("wk-user-wrap").style.display = "block";
  let exists = Array.from(userSel.options).some((opt) => opt.value === uid);
  if (!exists) {
    const opt = document.createElement("option");
    opt.value = uid;
    opt.textContent = name || uid;
    userSel.appendChild(opt);
  }
  userSel.value = uid;
  const resolvedName = userSel.options[userSel.selectedIndex]?.text || name || uid;
  document.getElementById("ptt-status").textContent = `Target locked → ${resolvedName}`;
  document.getElementById("ptt-panel")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  showToast(`PTT target set to ${resolvedName}`, "success");
}

function getTarget() {
  const t = document.getElementById("wk-target-type").value;
  if (t === "ALL") return { targetType: "ALL", targetUid: "ALL", targetName: "All Users", roomId: "control_room" };
  if (t === "ROOM") return { targetType: "ALL", targetUid: "ALL", targetName: "Control Room", roomId: "control_room" };
  const sel = document.getElementById("wk-target-user");
  const uid = sel.value;
  const name = sel.options[sel.selectedIndex]?.text || "User";
  return { targetType: "USER", targetUid: uid, targetName: name, roomId: "direct" };
}

function updateNowPlayingBar() {
  const bar = document.getElementById("now-playing-bar");
  document.getElementById("metric-queue").textContent = String(audioQueue.length);
  if (currentPlayingClip) {
    bar.classList.add("show");
    document.getElementById("np-title").textContent =
      `▶ Now Playing: ${currentPlayingClip.sender_name || "User"} → ${currentPlayingClip.target_name || currentPlayingClip.target_uid}`;
    const rem = audioQueue.length;
    document.getElementById("np-sub").textContent = rem > 0
      ? `${rem} more voice clip(s) queued sequentially`
      : "Live voice queue active — no overlap";
  } else {
    bar.classList.remove("show");
  }
}

function stopCurrentPlayback() {
  if (currentAudio) {
    try { currentAudio.pause(); currentAudio.src = ""; } catch {}
    currentAudio = null;
  }
  currentPlayingClip = null;
  isPlayingQueue = false;
  updateNowPlayingBar();
}

function enqueueClip(clip, forcePlayNow = false) {
  if (!clip?.audio_url) return;
  if (forcePlayNow) {
    audioQueue = audioQueue.filter((c) => c.id !== clip.id);
    audioQueue.unshift(clip);
    stopCurrentPlayback();
  } else {
    if (currentPlayingClip?.id === clip.id || audioQueue.some((c) => c.id === clip.id)) return;
    audioQueue.push(clip);
  }
  updateNowPlayingBar();
  drainAudioQueue();
}

function drainAudioQueue() {
  if (isPlayingQueue || !audioQueue.length) {
    updateNowPlayingBar();
    return;
  }
  const next = audioQueue.shift();
  currentPlayingClip = next;
  unreadClipIds.delete(next.id);
  isPlayingQueue = true;
  updateNowPlayingBar();
  renderClips();

  const a = new Audio(next.audio_url);
  currentAudio = a;
  const finish = () => {
    if (currentAudio !== a) return;
    currentAudio = null;
    currentPlayingClip = null;
    isPlayingQueue = false;
    updateNowPlayingBar();
    renderClips();
    drainAudioQueue();
  };
  a.onended = finish;
  a.onerror = () => {
    showToast(`Could not play clip from ${next.sender_name || "User"}.`, "error");
    finish();
  };
  a.play().catch(() => {
    showToast("Click 'Enable Auto-Play & Chime' to allow browser playback.", "error");
    finish();
  });
}

async function upsertStatus({ isSpeaking, pingTargetUid = null, pingAtMs = null }) {
  if (!ownerUser) return;
  const tgt = getTarget();
  const body = {
    user_id: ownerUser.uid,
    display_name: "CodeBihin Control Room",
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

function renderRadar() {
  const el = document.getElementById("wk-radar-grid");
  const now = Date.now();
  const nodes = allStatuses
    .filter((s) => s.role !== "OWNER" || s.user_id !== ownerUser?.uid)
    .slice(0, 16)
    .sort((a, b) => {
      const aSp = a.is_speaking && (now - Number(a.updated_at_ms || 0)) < 16000 ? 1 : 0;
      const bSp = b.is_speaking && (now - Number(b.updated_at_ms || 0)) < 16000 ? 1 : 0;
      if (aSp !== bSp) return bSp - aSp;
      return Number(b.updated_at_ms || 0) - Number(a.updated_at_ms || 0);
    });

  const activeRecentCount = nodes.filter((s) => (now - Number(s.updated_at_ms || 0)) < 180000).length;
  document.getElementById("metric-nodes").textContent = String(activeRecentCount);

  if (!nodes.length) {
    el.innerHTML = `<div style="color:#64748b;font-size:12.5px;grid-column:1/-1">No user Walkie-Talkie nodes online yet. Open Walkie-Talkie on Android to appear on radar.</div>`;
    return;
  }

  el.innerHTML = nodes.map((s) => {
    const ageMs = now - Number(s.updated_at_ms || 0);
    const speaking = Boolean(s.is_speaking) && ageMs < 16000;
    const online = ageMs < 180000;
    const cls = speaking ? "speaking" : online ? "online" : "";
    const statusText = speaking
      ? `🔴 SPEAKING LIVE <span class="eq-bars"><i></i><i></i><i></i></span>`
      : online
        ? `🟢 Standby • ${Math.max(1, Math.round(ageMs / 1000))}s ago`
        : `⚪ Idle • ${s.updated_at_ms ? new Date(Number(s.updated_at_ms)).toLocaleTimeString() : "—"}`;
    const name = s.display_name || s.user_id;
    return `
      <div class="radar-node ${cls}">
        <div style="font-weight:800;font-size:13px;color:#0f172a;display:flex;justify-content:space-between;gap:6px;align-items:center">
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(name)}</span>
          <span style="font-size:10px;padding:2px 6px;border-radius:99px;background:#e2e8f0;color:#334155">${escapeHtml(s.role || "USER")}</span>
        </div>
        <div style="font-size:11.5px;color:${speaking ? "#dc2626" : online ? "#0f766e" : "#64748b"};font-weight:700">${statusText}</div>
        <div style="font-size:11px;color:#64748b">Target: ${escapeHtml(s.target_uid || "ALL")}</div>
        <div class="btn-group" style="margin-top:2px">
          <button type="button" class="btn btn-primary btn-sm" data-talk-uid="${escapeHtml(s.user_id)}" data-talk-name="${escapeHtml(name)}">🎙 Talk</button>
          <button type="button" class="btn btn-sm" data-ping-uid="${escapeHtml(s.user_id)}" data-ping-name="${escapeHtml(name)}">🔔 Ping</button>
        </div>
      </div>
    `;
  }).join("");

  el.querySelectorAll("[data-talk-uid]").forEach((btn) => {
    btn.onclick = () => selectSpecificTarget(btn.dataset.talkUid, btn.dataset.talkName);
  });
  el.querySelectorAll("[data-ping-uid]").forEach((btn) => {
    btn.onclick = async () => {
      await upsertStatus({ isSpeaking: false, pingTargetUid: btn.dataset.pingUid, pingAtMs: Date.now() });
      showToast(`Connect alert ping sent to ${btn.dataset.pingName}!`, "success");
    };
  });
}

let lastClipsRenderKey = "";

function renderClips(force = false) {
  const el = document.getElementById("wk-clips-list");
  let list = allClips;
  if (filterMode === "OWNER") list = list.filter((c) => c.target_uid === "OWNER");
  if (filterMode === "ROOM") list = list.filter((c) => c.room_id === "control_room" || c.target_uid === "ALL");
  if (filterMode === "DIRECT") list = list.filter((c) => c.target_type === "USER");

  document.getElementById("wk-count").textContent = String(list.length);
  document.getElementById("metric-clips").textContent = String(allClips.length);

  // Never interrupt an inline <audio> element actively playing
  const anyInlinePlaying = Array.from(el.querySelectorAll("audio")).some((a) => !a.paused && !a.ended);
  const renderKey = `${filterMode}|${currentPlayingClip?.id || ""}|${list.map((c) => c.id).join(",")}|${[...unreadClipIds].join(",")}`;
  if (!force && (anyInlinePlaying || renderKey === lastClipsRenderKey)) {
    return;
  }
  lastClipsRenderKey = renderKey;

  if (!list.length) {
    el.innerHTML = `<div style="padding:18px 0">No voice transmissions yet in this filter.</div>`;
    return;
  }

  el.innerHTML = list.map((c) => {
    const isOwner = c.sender_role === "OWNER";
    const isPlaying = currentPlayingClip?.id === c.id;
    const isUnread = unreadClipIds.has(c.id);
    const badge = isOwner
      ? `<span style="background:#0b4447;color:#fff;font-size:10px;padding:2px 7px;border-radius:99px;font-weight:700">CONTROL ROOM</span>`
      : `<span style="background:#e6f8f7;color:#0b4447;font-size:10px;padding:2px 7px;border-radius:99px;font-weight:700">USER</span>`;
    const dur = Math.max(1, Math.round((Number(c.duration_ms) || 1000) / 1000));
    const ts = c.created_at_ms ? new Date(Number(c.created_at_ms)).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "medium" }) : "";
    const rowCls = isPlaying ? "playing" : isUnread ? "unread" : "";
    return `
      <div class="clip-row ${rowCls}">
        <div style="min-width:200px;flex:1">
          <div style="font-weight:700;color:#0f172a;display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            ${isPlaying ? "<span>▶</span>" : isUnread ? `<span style="color:#dc2626">●</span>` : ""}
            ${badge} ${escapeHtml(c.sender_name || c.sender_uid)} <span style="color:#64748b">→</span> ${escapeHtml(c.target_name || c.target_uid)}
          </div>
          <div style="font-size:11.5px;color:#64748b;margin-top:2px;font-family:ui-monospace,monospace">${dur}s • ${escapeHtml(ts)}</div>
        </div>
        <audio controls preload="none" src="${escapeHtml(c.audio_url)}" style="height:34px;max-width:220px"></audio>
        <div class="btn-group">
          <button type="button" class="btn btn-sm" data-play-q="${escapeHtml(c.id)}" title="Play through Control Room queue">▶ Play</button>
          ${!isOwner ? `<button type="button" class="btn btn-primary btn-sm" data-reply-uid="${escapeHtml(c.sender_uid)}" data-reply-name="${escapeHtml(c.sender_name || c.sender_uid)}">↩ Reply</button>` : ""}
          <button type="button" class="btn btn-sm btn-danger" data-del="${escapeHtml(c.id)}">Delete</button>
        </div>
      </div>
    `;
  }).join("");

  el.querySelectorAll("[data-play-q]").forEach((btn) => {
    btn.onclick = () => {
      const clip = allClips.find((x) => x.id === btn.dataset.playQ);
      if (clip) enqueueClip(clip, true);
    };
  });
  el.querySelectorAll("[data-reply-uid]").forEach((btn) => {
    btn.onclick = () => selectSpecificTarget(btn.dataset.replyUid, btn.dataset.replyName);
  });
  el.querySelectorAll("[data-del]").forEach((btn) => {
    btn.onclick = async () => {
      const res = await fetch(`${SUPABASE_URL}/rest/v1/walkie_clips?id=eq.${encodeURIComponent(btn.dataset.del)}`, {
        method: "DELETE",
        headers: HEADERS,
      });
      if (!res.ok) { showToast(`Delete failed (HTTP ${res.status})`, "error"); return; }
      allClips = allClips.filter((x) => x.id !== btn.dataset.del);
      audioQueue = audioQueue.filter((x) => x.id !== btn.dataset.del);
      unreadClipIds.delete(btn.dataset.del);
      updateNowPlayingBar();
      renderClips();
      showToast("Voice clip removed.", "success");
    };
  });
}

async function pollLive() {
  const syncEl = document.getElementById("wk-sync-status");
  try {
    const [stResp, clResp] = await Promise.all([
      fetch(`${SUPABASE_URL}/rest/v1/walkie_status?order=updated_at_ms.desc&limit=40`, { headers: HEADERS }),
      fetch(`${SUPABASE_URL}/rest/v1/walkie_clips?order=created_at_ms.desc&limit=60`, { headers: HEADERS }),
    ]);
    if (!stResp.ok || !clResp.ok) throw new Error(`HTTP ${stResp.status}/${clResp.status}`);
    const [stRes, clRes] = await Promise.all([stResp.json(), clResp.json()]);

    syncEl.textContent = `Supabase Live Sync: Connected • Last heartbeat ${new Date().toLocaleTimeString()} • Hard-logic queue ready`;

    const now = Date.now();
    allStatuses = Array.isArray(stRes) ? stRes : [];
    const speakers = allStatuses.filter((s) => s.is_speaking && (now - Number(s.updated_at_ms || 0)) < 16000);

    document.getElementById("metric-speakers").textContent = String(speakers.length);
    document.getElementById("metric-speakers-box").classList.toggle("alert", speakers.length > 0);

    const sysPill = document.getElementById("wk-system-pill");
    const sysLbl = document.getElementById("wk-system-label");
    const banner = document.getElementById("live-speaker-banner");

    if (speakers.length) {
      const sp = speakers[0];
      lastLiveSpeaker = sp;
      sysPill.classList.add("live");
      sysLbl.textContent = `LIVE ON AIR (${speakers.length})`;
      document.getElementById("live-speaker-text").textContent =
        `LIVE SPEAKING: ${sp.display_name || sp.user_id} (${sp.role}) → ${sp.target_uid}`;
      banner.classList.add("show");
      if (lastAlertSpeakerUid !== sp.user_id && sp.user_id !== ownerUser?.uid) {
        lastAlertSpeakerUid = sp.user_id;
        playRadioChime("live");
      }
    } else {
      lastLiveSpeaker = null;
      lastAlertSpeakerUid = null;
      sysPill.classList.remove("live");
      sysLbl.textContent = "STANDBY";
      banner.classList.remove("show");
    }
    renderRadar();

    if (Array.isArray(clRes)) {
      if (!primed) {
        seenClipIds = new Set(clRes.map((c) => c.id));
        primed = true;
      } else {
        const auto = document.getElementById("wk-autoplay").checked;
        // Reverse so multiple simultaneous fresh clips enqueue oldest -> newest
        const freshList = clRes
          .filter((c) => !seenClipIds.has(c.id) && c.sender_uid !== ownerUser?.uid)
          .sort((a, b) => Number(a.created_at_ms || 0) - Number(b.created_at_ms || 0));

        if (freshList.length) {
          freshList.forEach((c) => {
            unreadClipIds.add(c.id);
            seenClipIds.add(c.id);
            if (auto && audioUnlocked) enqueueClip(c, false);
          });
          playRadioChime("clip");
          const newest = freshList[freshList.length - 1];
          showToast(`🎙️ ${freshList.length} new voice clip(s) — latest from ${newest.sender_name || "User"}`, "success");
        }
        clRes.forEach((c) => seenClipIds.add(c.id));
      }
      allClips = clRes;
      renderClips();
    }
  } catch (e) {
    syncEl.textContent = `Supabase Live Sync: Reconnecting… (${e.message})`;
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
        statusEl.textContent = "Uploading transmission…";
        try {
          const up = await uploadToSupabase("chat-media", `walkie/${tgt.roomId}`, file);
          const ins = await fetch(`${SUPABASE_URL}/rest/v1/walkie_clips`, {
            method: "POST",
            headers: { ...HEADERS, "Content-Type": "application/json", Prefer: "return=minimal" },
            body: JSON.stringify({
              room_id: tgt.roomId,
              sender_uid: ownerUser.uid,
              sender_name: "CodeBihin Control Room",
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
          statusEl.textContent = `✓ Transmitted to ${tgt.targetName}!`;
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
      statusEl.textContent = `🔴 ON AIR → ${getTarget().targetName}…`;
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
  if (!audioCtx) {
    try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch {}
  }
  playRadioChime("clip");
  document.getElementById("btn-unlock-audio").textContent = "🔊 Live Audio & Chime Active";
  showToast("Sequential auto-play & chime enabled! You will hear every voice live.", "success");
  drainAudioQueue();
};
document.getElementById("btn-refresh-wk").onclick = pollLive;
document.getElementById("btn-ptt").onclick = togglePtt;
document.getElementById("btn-skip-queue").onclick = () => {
  stopCurrentPlayback();
  drainAudioQueue();
};
document.getElementById("btn-clear-queue").onclick = () => {
  audioQueue = [];
  stopCurrentPlayback();
  renderClips();
};
document.getElementById("btn-reply-live-speaker").onclick = () => {
  if (lastLiveSpeaker) selectSpecificTarget(lastLiveSpeaker.user_id, lastLiveSpeaker.display_name || lastLiveSpeaker.user_id);
};
document.getElementById("wk-target-type").onchange = (e) => {
  document.getElementById("wk-user-wrap").style.display = e.target.value === "USER" ? "block" : "none";
};
document.getElementById("btn-ping-user").onclick = async () => {
  const tgt = getTarget();
  await upsertStatus({ isSpeaking: false, pingTargetUid: tgt.targetUid, pingAtMs: Date.now() });
  showToast(`Connect alert ping sent to ${tgt.targetName}!`, "success");
};
document.querySelectorAll(".tab-pill").forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll(".tab-pill").forEach((x) => x.classList.remove("active"));
    b.classList.add("active");
    filterMode = b.dataset.f;
    renderClips();
  };
});

// Spacebar PTT shortcut when not focused on form controls
document.addEventListener("keydown", (e) => {
  if (e.code === "Space" && !e.repeat && !["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(document.activeElement?.tagName)) {
    e.preventDefault();
    togglePtt();
  }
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

  const preUser = new URLSearchParams(location.search).get("user");
  if (preUser) {
    const found = directory.find((u) => u.uid === preUser);
    selectSpecificTarget(preUser, found?.displayName || preUser);
  }

  await pollLive();
  setInterval(pollLive, 2500);
});
