import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  signOut,
  deleteUser,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  getCountFromServer,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  writeBatch,
  serverTimestamp,
  Timestamp,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db, auth, writeAuditLog } from "./auth-guard.js";
import { FIREBASE_CONFIG } from "./firebase-config.js";
import {
  mirrorOwnerNotificationToSupabase,
  deleteOwnerNotificationFromSupabase,
  publishAppReleaseToSupabase,
  triggerReadyReleaseInSupabase,
  normalizeDirectApkUrl,
  mirrorPlatformFlagsToSupabase,
} from "./supabase-config.js";

function sortedPairId(uidA, uidB) {
  return [String(uidA), String(uidB)].sort().join("_");
}

async function safeCount(q) {
  try {
    const snap = await getCountFromServer(q);
    return snap.data().count || 0;
  } catch {
    return 0;
  }
}

export async function getDashboardStats() {
  const [
    totalUsers,
    approvedUsers,
    pendingRegistrations,
    blockedAccounts,
    suspendedAccounts,
    totalConversations,
    openSupportTickets,
    activeRestrictions,
    phonePacketBuckets,
    backupRecords,
    scheduledNotifications,
    autoNotifications,
    sentNotifications,
  ] = await Promise.all([
    safeCount(collection(db, "users")),
    safeCount(query(collection(db, "users"), where("accountStatus", "==", "APPROVED"))),
    safeCount(query(collection(db, "users"), where("accountStatus", "==", "PENDING_APPROVAL"))),
    safeCount(query(collection(db, "users"), where("accountStatus", "==", "BLOCKED"))),
    safeCount(query(collection(db, "users"), where("accountStatus", "==", "SUSPENDED"))),
    safeCount(collection(db, "conversations")),
    safeCount(query(collection(db, "supportTickets"), where("status", "in", ["OPEN", "IN_PROGRESS"]))),
    safeCount(query(collection(db, "adminContactRestrictions"), where("active", "==", true))),
    safeCount(collection(db, "phonePackets")),
    safeCount(collection(db, "backupRecords")),
    safeCount(query(collection(db, "notifications"), where("status", "==", "SCHEDULED"))),
    safeCount(query(collection(db, "notifications"), where("mode", "==", "AUTO"), where("status", "==", "ACTIVE"))),
    safeCount(query(collection(db, "notifications"), where("status", "==", "SENT"))),
  ]);

  return {
    totalUsers,
    approvedUsers,
    pendingRegistrations,
    blockedAccounts,
    suspendedAccounts,
    totalConversations,
    openSupportTickets,
    activeRestrictions,
    phonePacketBuckets,
    backupRecords,
    scheduledNotifications,
    autoNotifications,
    sentNotifications,
  };
}

export async function approveRegistration(targetUid) {
  const owner = auth.currentUser;
  const regRef = doc(db, "registrationRequests", targetUid);
  const regSnap = await getDoc(regRef);
  const batch = writeBatch(db);
  batch.set(
    doc(db, "users", targetUid),
    {
      accountStatus: "APPROVED",
      approvedAt: serverTimestamp(),
      approvedByUid: owner.uid,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
  batch.set(
    doc(db, "publicProfiles", targetUid),
    { uid: targetUid, accountStatus: "APPROVED", updatedAt: serverTimestamp() },
    { merge: true }
  );
  if (regSnap.exists()) {
    batch.update(regRef, {
      status: "APPROVED",
      reviewedByUid: owner.uid,
      reviewedByEmail: String(owner.email || "").toLowerCase(),
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  await batch.commit();

  // Trigger any active WELCOME_ON_APPROVAL auto notification template
  try {
    const autoSnap = await getDocs(
      query(
        collection(db, "notifications"),
        where("mode", "==", "AUTO"),
        where("autoTrigger", "==", "WELCOME_ON_APPROVAL"),
        where("status", "==", "ACTIVE")
      )
    );
    for (const tpl of autoSnap.docs) {
      const d = tpl.data();
      const autoRef = await addDoc(collection(db, "notifications"), {
        title: String(d.title || "Welcome to CodeBihin").slice(0, 120),
        body: String(d.body || "Your account has been approved.").slice(0, 1000),
        targetType: "USER",
        targetUid,
        targetLabel: String(targetUid).slice(0, 120),
        mode: "INSTANT",
        autoTrigger: "WELCOME_ON_APPROVAL",
        status: "SENT",
        scheduledFor: null,
        sentAt: serverTimestamp(),
        priority: d.priority || "normal",
        createdByUid: owner.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await mirrorOwnerNotificationToSupabase({
        id: autoRef.id,
        title: String(d.title || "Welcome to CodeBihin").slice(0, 120),
        body: String(d.body || "Your account has been approved.").slice(0, 1000),
        targetType: "USER",
        targetUid,
        priority: d.priority || "normal",
        kind: "ALERT",
        sentAtMs: Date.now(),
      }).catch(() => {});
    }
  } catch (e) {
    console.warn("Auto welcome notification skipped:", e.message);
  }

  await writeAuditLog({ action: "OWNER_APPROVED_REGISTRATION", targetUid });
}

export async function rejectRegistration(targetUid, reason = "") {
  const owner = auth.currentUser;
  const cleanReason = String(reason || "Registration rejected by administration.").slice(0, 500);
  const regRef = doc(db, "registrationRequests", targetUid);
  const regSnap = await getDoc(regRef);
  const batch = writeBatch(db);
  batch.set(
    doc(db, "users", targetUid),
    {
      accountStatus: "REJECTED",
      rejectionReason: cleanReason,
      rejectedAt: serverTimestamp(),
      rejectedByUid: owner.uid,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
  batch.set(
    doc(db, "publicProfiles", targetUid),
    { uid: targetUid, accountStatus: "REJECTED", updatedAt: serverTimestamp() },
    { merge: true }
  );
  if (regSnap.exists()) {
    batch.update(regRef, {
      status: "REJECTED",
      reason: cleanReason,
      reviewedByUid: owner.uid,
      reviewedByEmail: String(owner.email || "").toLowerCase(),
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  await batch.commit();
  await writeAuditLog({ action: "OWNER_REJECTED_REGISTRATION", targetUid, reason: cleanReason });
}

export async function blockAccount(targetUid, reason = "") {
  const owner = auth.currentUser;
  if (targetUid === owner.uid) throw new Error("Owner cannot block their own account.");
  const userRef = doc(db, "users", targetUid);
  const snap = await getDoc(userRef);
  if (!snap.exists()) throw new Error("User document not found.");

  const u = snap.data();
  const prevStatus = u.accountStatus === "BLOCKED"
    ? u.previousAccountStatus || "PENDING_APPROVAL"
    : u.accountStatus || "PENDING_APPROVAL";
  const cleanReason = String(reason || "Blocked by administration.").slice(0, 500);
  const ownerEmail = String(owner.email || "").toLowerCase();

  const batch = writeBatch(db);
  batch.set(
    userRef,
    {
      accountStatus: "BLOCKED",
      previousAccountStatus: prevStatus,
      blockReason: cleanReason,
      blockedAt: serverTimestamp(),
      blockedByUid: owner.uid,
      forceLogout: true,
      forceLogoutAt: serverTimestamp(),
      tokensInvalidBeforeMs: Date.now(),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
  batch.set(
    doc(db, "publicProfiles", targetUid),
    { uid: targetUid, accountStatus: "BLOCKED", updatedAt: serverTimestamp() },
    { merge: true }
  );
  batch.set(
    doc(db, "adminAccountBlocks", targetUid),
    {
      uid: targetUid,
      userEmail: u.email || "",
      displayName: u.displayName || "",
      active: true,
      action: "BLOCK",
      reason: cleanReason,
      previousStatus: prevStatus,
      adminUid: owner.uid,
      adminEmail: ownerEmail,
      blockedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
  await batch.commit();

  await addDoc(collection(db, "adminAccountBlocks", targetUid, "history"), {
    action: "BLOCK",
    reason: cleanReason,
    previousStatus: prevStatus,
    adminUid: owner.uid,
    adminEmail: ownerEmail,
    createdAt: serverTimestamp(),
  });

  await writeAuditLog({
    action: "OWNER_BLOCKED_ACCOUNT",
    targetUid,
    reason: cleanReason,
    metadata: { previousStatus: prevStatus },
  });
}

export async function unblockAccount(targetUid, reason = "") {
  const owner = auth.currentUser;
  const userRef = doc(db, "users", targetUid);
  const snap = await getDoc(userRef);
  if (!snap.exists()) throw new Error("User document not found.");

  const prev = snap.data().previousAccountStatus;
  const restoredStatus = ["APPROVED", "REJECTED", "PENDING_APPROVAL", "SUSPENDED"].includes(prev)
    ? prev
    : "PENDING_APPROVAL";
  const cleanReason = String(reason || "Unblocked by administration.").slice(0, 500);
  const ownerEmail = String(owner.email || "").toLowerCase();

  const batch = writeBatch(db);
  batch.set(
    userRef,
    {
      accountStatus: restoredStatus,
      blockReason: "",
      forceLogout: false,
      unblockedAt: serverTimestamp(),
      unblockedByUid: owner.uid,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
  batch.set(
    doc(db, "publicProfiles", targetUid),
    { uid: targetUid, accountStatus: restoredStatus, updatedAt: serverTimestamp() },
    { merge: true }
  );
  batch.set(
    doc(db, "adminAccountBlocks", targetUid),
    {
      uid: targetUid,
      active: false,
      action: "UNBLOCK",
      restoredStatus,
      unblockReason: cleanReason,
      adminUid: owner.uid,
      adminEmail: ownerEmail,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
  await batch.commit();

  await addDoc(collection(db, "adminAccountBlocks", targetUid, "history"), {
    action: "UNBLOCK",
    reason: cleanReason,
    restoredStatus,
    adminUid: owner.uid,
    adminEmail: ownerEmail,
    createdAt: serverTimestamp(),
  });

  await writeAuditLog({
    action: "OWNER_UNBLOCKED_ACCOUNT",
    targetUid,
    reason: cleanReason,
    metadata: { restoredStatus },
  });
}

export async function suspendAccount(targetUid, reason = "") {
  const owner = auth.currentUser;
  if (targetUid === owner.uid) throw new Error("Owner cannot suspend their own account.");
  const userRef = doc(db, "users", targetUid);
  const snap = await getDoc(userRef);
  if (!snap.exists()) throw new Error("User document not found.");
  const prevStatus = snap.data().accountStatus || "PENDING_APPROVAL";
  const cleanReason = String(reason || "Suspended by administration.").slice(0, 500);

  const batch = writeBatch(db);
  batch.set(
    userRef,
    {
      accountStatus: "SUSPENDED",
      previousAccountStatus: prevStatus,
      suspendReason: cleanReason,
      suspendedByUid: owner.uid,
      suspendedAt: serverTimestamp(),
      forceLogout: true,
      forceLogoutAt: serverTimestamp(),
      tokensInvalidBeforeMs: Date.now(),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
  batch.set(
    doc(db, "publicProfiles", targetUid),
    { uid: targetUid, accountStatus: "SUSPENDED", updatedAt: serverTimestamp() },
    { merge: true }
  );
  await batch.commit();
  await writeAuditLog({ action: "OWNER_SUSPENDED_ACCOUNT", targetUid, reason: cleanReason });
}

export async function reactivateAccount(targetUid, reason = "") {
  const userRef = doc(db, "users", targetUid);
  const snap = await getDoc(userRef);
  if (!snap.exists()) throw new Error("User document not found.");
  const prev = snap.data().previousAccountStatus;
  const restoredStatus = ["APPROVED", "PENDING_APPROVAL", "REJECTED"].includes(prev)
    ? prev
    : "PENDING_APPROVAL";

  const batch = writeBatch(db);
  batch.set(
    userRef,
    { accountStatus: restoredStatus, suspendReason: "", updatedAt: serverTimestamp() },
    { merge: true }
  );
  batch.set(
    doc(db, "publicProfiles", targetUid),
    { uid: targetUid, accountStatus: restoredStatus, updatedAt: serverTimestamp() },
    { merge: true }
  );
  await batch.commit();
  await writeAuditLog({
    action: "OWNER_REACTIVATED_ACCOUNT",
    targetUid,
    reason: String(reason || "Reactivated by owner.").slice(0, 500),
    metadata: { restoredStatus },
  });
}

export async function forceLogoutUser(targetUid, reason = "") {
  const owner = auth.currentUser;
  if (targetUid === owner.uid) throw new Error("Owner cannot force-logout their own session.");
  await updateDoc(doc(db, "users", targetUid), {
    forceLogout: true,
    forceLogoutAt: serverTimestamp(),
    tokensInvalidBeforeMs: Date.now(),
    updatedAt: serverTimestamp(),
  });
  await writeAuditLog({
    action: "OWNER_FORCE_LOGOUT_USER",
    targetUid,
    reason: String(reason || "Forced sign-out by owner.").slice(0, 500),
  });
}

export async function updateUserProfileOwner(targetUid, { displayName, phoneNumber, accountStatus, reason = "" }) {
  const cleanName = String(displayName || "").trim();
  if (cleanName.length < 2 || cleanName.length > 80) {
    throw new Error("Display name must be between 2 and 80 characters.");
  }
  const allowedStatuses = ["PENDING_APPROVAL", "APPROVED", "REJECTED", "SUSPENDED", "BLOCKED"];
  if (!allowedStatuses.includes(accountStatus)) {
    throw new Error("Invalid account status.");
  }
  const userRef = doc(db, "users", targetUid);
  const snap = await getDoc(userRef);
  if (!snap.exists()) throw new Error("User not found.");

  const updates = {
    displayName: cleanName,
    accountStatus,
    updatedAt: serverTimestamp(),
  };
  const rawPhone = String(phoneNumber || "").trim();
  if (rawPhone) {
    const cleaned = rawPhone.replace(/[^\d+]/g, "");
    const e164 = cleaned.startsWith("+") ? cleaned : `+91${cleaned.replace(/^0+/, "")}`;
    if (!/^\+[1-9]\d{6,14}$/.test(e164)) {
      throw new Error("Enter a valid mobile number (e.g. +919412345678 or 9412345678).");
    }
    const digits = e164.slice(1);
    const national = digits.startsWith("91") && digits.length === 12 ? digits.slice(2) : digits.slice(-10);
    updates.phoneE164Masked = `${e164.slice(0, 3)}••••${e164.slice(-3)}`;
    updates.phonePacket = national.slice(0, 2) || "00";
    updates.phone = e164;
  }
  if (accountStatus === "BLOCKED") {
    updates.blockReason = String(reason || "Blocked by administration.").slice(0, 500);
    updates.blockedByUid = auth.currentUser.uid;
    updates.blockedAt = serverTimestamp();
    updates.forceLogout = true;
    updates.tokensInvalidBeforeMs = Date.now();
  } else if (accountStatus === "SUSPENDED") {
    updates.suspendReason = String(reason || "Suspended by administration.").slice(0, 500);
    updates.suspendedByUid = auth.currentUser.uid;
    updates.suspendedAt = serverTimestamp();
    updates.forceLogout = true;
    updates.tokensInvalidBeforeMs = Date.now();
  } else if (accountStatus === "REJECTED") {
    updates.rejectionReason = String(reason || "Rejected by administration.").slice(0, 500);
    updates.rejectedByUid = auth.currentUser.uid;
    updates.rejectedAt = serverTimestamp();
  } else if (accountStatus === "APPROVED") {
    updates.blockReason = "";
    updates.suspendReason = "";
    updates.approvedByUid = auth.currentUser.uid;
    updates.approvedAt = serverTimestamp();
  }

  const batch = writeBatch(db);
  batch.update(userRef, updates);
  batch.set(
    doc(db, "publicProfiles", targetUid),
    { uid: targetUid, displayName: cleanName, accountStatus, updatedAt: serverTimestamp() },
    { merge: true }
  );
  await batch.commit();

  await writeAuditLog({
    action: "OWNER_EDITED_USER_PROFILE",
    targetUid,
    reason: String(reason || `Updated name=${cleanName}, status=${accountStatus}`).slice(0, 500),
    metadata: { displayName: cleanName, accountStatus, phoneUpdated: Boolean(rawPhone) },
  });
}

export async function verifyUserProfile(targetUid, { verified, reason = "" }) {
  const owner = auth.currentUser;
  const isVerified = Boolean(verified);
  const cleanReason = String(reason || (isVerified ? "Officially verified by CodeBihin administration." : "Verification removed.")).trim().slice(0, 200);
  const nowMs = Date.now();
  const batch = writeBatch(db);
  batch.update(doc(db, "users", targetUid), {
    verified: isVerified,
    verifiedReason: isVerified ? cleanReason : "",
    verifiedByUid: owner.uid,
    verifiedAt: serverTimestamp(),
    verifiedAtMs: isVerified ? nowMs : 0,
    updatedAt: serverTimestamp(),
  });
  batch.set(
    doc(db, "publicProfiles", targetUid),
    {
      uid: targetUid,
      verified: isVerified,
      verifiedReason: isVerified ? cleanReason : "",
      verifiedByUid: owner.uid,
      verifiedAt: serverTimestamp(),
      verifiedAtMs: isVerified ? nowMs : 0,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
  await batch.commit();
  await writeAuditLog({
    action: isVerified ? "OWNER_VERIFIED_USER" : "OWNER_UNVERIFIED_USER",
    targetUid,
    reason: cleanReason,
    metadata: { verified: isVerified },
  });
}

export async function deleteUserAccount(targetUid, reason = "") {
  const owner = auth.currentUser;
  if (targetUid === owner.uid) throw new Error("Owner cannot delete their own account.");
  const userRef = doc(db, "users", targetUid);
  const snap = await getDoc(userRef);
  const batch = writeBatch(db);
  if (snap.exists()) {
    const u = snap.data();
    batch.delete(userRef);
    if (u.phoneHash) {
      batch.delete(doc(db, "phoneIndex", u.phoneHash));
      if (u.phonePacket) {
        batch.delete(doc(db, "phonePackets", u.phonePacket, "entries", u.phoneHash));
      }
    }
  }
  batch.delete(doc(db, "publicProfiles", targetUid));
  batch.delete(doc(db, "registrationRequests", targetUid));
  batch.delete(doc(db, "deviceTokens", targetUid));
  batch.delete(doc(db, "driveConnections", targetUid));
  await batch.commit();
  await writeAuditLog({
    action: "OWNER_DELETED_USER",
    targetUid,
    reason: String(reason || "Deleted Firestore profile records (Spark free mode).").slice(0, 500),
  });
}

export async function createContactRestriction(userAUid, userBUid, reason = "") {
  const owner = auth.currentUser;
  if (!userAUid || !userBUid || userAUid === userBUid) {
    throw new Error("Select two distinct users.");
  }
  const [snapA, snapB] = await Promise.all([
    getDoc(doc(db, "users", userAUid)),
    getDoc(doc(db, "users", userBUid)),
  ]);
  const pairId = sortedPairId(userAUid, userBUid);
  const ref = doc(db, "adminContactRestrictions", pairId);
  const existing = await getDoc(ref);
  const cleanReason = String(reason || "Administrative restriction.").slice(0, 500);
  const ownerEmail = String(owner.email || "").toLowerCase();
  const userAName = snapA.exists() ? snapA.data().displayName || "User" : userAUid;
  const userBName = snapB.exists() ? snapB.data().displayName || "User" : userBUid;

  if (existing.exists()) {
    // Preserve immutable pairId, participants, userAUid, userBUid, createdAt on re-restriction
    await updateDoc(ref, {
      active: true,
      reason: cleanReason,
      adminUid: owner.uid,
      adminEmail: ownerEmail,
      updatedAt: serverTimestamp(),
    });
  } else {
    const [sortedA, sortedB] = [userAUid, userBUid].sort();
    await setDoc(ref, {
      pairId,
      participants: [sortedA, sortedB],
      userAUid: sortedA,
      userAName: sortedA === userAUid ? userAName : userBName,
      userBUid: sortedB,
      userBName: sortedB === userBUid ? userBName : userAName,
      active: true,
      reason: cleanReason,
      adminUid: owner.uid,
      adminEmail: ownerEmail,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  await addDoc(collection(db, "adminContactRestrictions", pairId, "history"), {
    action: "RESTRICT",
    reason: cleanReason,
    adminUid: owner.uid,
    adminEmail: ownerEmail,
    createdAt: serverTimestamp(),
  });

  await writeAuditLog({
    action: "OWNER_CREATED_CONTACT_RESTRICTION",
    targetUid: pairId,
    reason: cleanReason,
    metadata: { userAUid, userBUid },
  });
}

export async function removeContactRestriction(pairId, reason = "") {
  const owner = auth.currentUser;
  const cleanReason = String(reason || "Restriction lifted.").slice(0, 500);
  const ownerEmail = String(owner.email || "").toLowerCase();
  await updateDoc(doc(db, "adminContactRestrictions", pairId), {
    active: false,
    removedReason: cleanReason,
    removedByUid: owner.uid,
    removedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  await addDoc(collection(db, "adminContactRestrictions", pairId, "history"), {
    action: "REMOVE_RESTRICTION",
    reason: cleanReason,
    adminUid: owner.uid,
    adminEmail: ownerEmail,
    createdAt: serverTimestamp(),
  });
  await writeAuditLog({ action: "OWNER_REMOVED_CONTACT_RESTRICTION", targetUid: pairId, reason: cleanReason });
}

export async function clearConversation(conversationId, reason = "") {
  const msgsSnap = await getDocs(collection(db, "conversations", conversationId, "messages"));
  const docs = msgsSnap.docs;
  for (let i = 0; i < docs.length; i += 400) {
    const batch = writeBatch(db);
    docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
  await updateDoc(doc(db, "conversations", conversationId), {
    hasMessages: false,
    lastMessageCipher: null,
    lastMessageText: "",
    lastSenderUid: "",
    lastMessageAt: null,
    lastMessageAtMs: 0,
    updatedAt: serverTimestamp(),
  });
  await writeAuditLog({
    action: "OWNER_CLEARED_CONVERSATION",
    targetUid: conversationId,
    reason: String(reason || "Cleared by owner.").slice(0, 500),
    metadata: { deletedMessages: docs.length },
  });
}

export async function deleteConversation(conversationId, reason = "") {
  const msgsSnap = await getDocs(collection(db, "conversations", conversationId, "messages"));
  const docs = msgsSnap.docs;
  for (let i = 0; i < docs.length; i += 400) {
    const batch = writeBatch(db);
    docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
  await deleteDoc(doc(db, "conversations", conversationId));
  await writeAuditLog({
    action: "OWNER_DELETED_CONVERSATION",
    targetUid: conversationId,
    reason: String(reason || "Deleted by owner.").slice(0, 500),
  });
}

export async function replySupportTicket(ticketId, message, status = null) {
  const owner = auth.currentUser;
  const cleanMsg = String(message || "").trim();
  if (!cleanMsg) throw new Error("Reply message cannot be empty.");
  if (cleanMsg.length > 4000) throw new Error("Reply message cannot exceed 4000 characters.");

  await addDoc(collection(db, "supportTickets", ticketId, "replies"), {
    senderUid: owner.uid,
    senderRole: "OWNER",
    senderName: "CodeBihin Support",
    message: cleanMsg,
    createdAt: serverTimestamp(),
  });

  const updates = { updatedAt: serverTimestamp() };
  if (status) updates.status = status;
  await updateDoc(doc(db, "supportTickets", ticketId), updates);

  await writeAuditLog({
    action: "OWNER_REPLIED_SUPPORT_TICKET",
    targetUid: ticketId,
    metadata: { status: status || "" },
  });
}

export async function updateTicketStatus(ticketId, status) {
  await updateDoc(doc(db, "supportTickets", ticketId), {
    status,
    updatedAt: serverTimestamp(),
  });
  await writeAuditLog({
    action: "OWNER_UPDATED_TICKET_STATUS",
    targetUid: ticketId,
    metadata: { status },
  });
}

export async function updateSystemSettings(settings) {
  const payload = {
    requireApproval: Boolean(settings.requireApproval),
    registrationEnabled: Boolean(settings.registrationEnabled),
    messagingEnabled: Boolean(settings.messagingEnabled),
    maintenanceMode: Boolean(settings.maintenanceMode),
    screenshotProtection: Boolean(settings.screenshotProtection),
    internalLocationTracking: Boolean(settings.internalLocationTracking),
    walkieEnabled: settings.walkieEnabled !== false,
    callingEnabled: settings.callingEnabled !== false,
    liveLocationEnabled: settings.liveLocationEnabled !== false,
    mediaSharingEnabled: settings.mediaSharingEnabled !== false,
    maintenanceMessage: String(settings.maintenanceMessage || "").trim().slice(0, 500),
    appNotice: String(settings.appNotice || "").trim().slice(0, 500),
    updatedAt: serverTimestamp(),
  };
  if (settings.contactEmail !== undefined) {
    const email = String(settings.contactEmail || "").trim().slice(0, 160);
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("Enter a valid contact email address.");
    payload.contactEmail = email;
  }
  if (settings.appWebsiteUrl !== undefined) {
    const url = String(settings.appWebsiteUrl || "").trim().slice(0, 500);
    if (url && (!/^https:\/\/[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+(\/[^\s]*)?$/.test(url) || url.includes(".."))) {
      throw new Error("Website URL must be a valid https:// domain URL.");
    }
    payload.appWebsiteUrl = url;
  }
  if (settings.aboutText !== undefined) {
    payload.aboutText = String(settings.aboutText || "").trim().slice(0, 2000);
  }
  if (settings.privacyPolicyText !== undefined) {
    payload.privacyPolicyText = String(settings.privacyPolicyText || "").trim().slice(0, 8000);
  }
  await setDoc(doc(db, "systemSettings", "global"), payload, { merge: true });
  await mirrorPlatformFlagsToSupabase(payload).catch((e) => {
    console.warn("platform_flags mirror warning:", e);
  });
  await writeAuditLog({
    action: "OWNER_UPDATED_SYSTEM_SETTINGS",
    metadata: {
      requireApproval: payload.requireApproval,
      registrationEnabled: payload.registrationEnabled,
      messagingEnabled: payload.messagingEnabled,
      maintenanceMode: payload.maintenanceMode,
      screenshotProtection: payload.screenshotProtection,
      internalLocationTracking: payload.internalLocationTracking,
      walkieEnabled: payload.walkieEnabled,
      callingEnabled: payload.callingEnabled,
      liveLocationEnabled: payload.liveLocationEnabled,
      mediaSharingEnabled: payload.mediaSharingEnabled,
    },
  });
}

// --- Notifications Center (100% Free Spark Mode: Instant, Scheduled, Auto, Edit, Delete) ---

export async function createNotification(payload) {
  const owner = auth.currentUser;
  const mode = payload.mode || "INSTANT";
  const scheduledDate = payload.scheduledFor ? new Date(payload.scheduledFor) : null;
  let status = payload.status;
  if (!status) {
    if (mode === "INSTANT") status = "SENT";
    else if (mode === "SCHEDULED") status = "SCHEDULED";
    else status = "ACTIVE";
  }

  const record = {
    title: String(payload.title || "").trim().slice(0, 120),
    body: String(payload.body || "").trim().slice(0, 1000),
    targetType: payload.targetType === "USER" ? "USER" : "ALL",
    targetUid: payload.targetType === "USER" ? String(payload.targetUid || "") : "",
    targetLabel: String(payload.targetLabel || "All Users").slice(0, 120),
    mode,
    autoTrigger: mode === "AUTO" ? String(payload.autoTrigger || "WELCOME_ON_APPROVAL") : "",
    status,
    scheduledFor: mode === "SCHEDULED" && scheduledDate ? Timestamp.fromDate(scheduledDate) : null,
    sentAt: status === "SENT" ? serverTimestamp() : null,
    priority: payload.priority === "high" ? "high" : "normal",
    createdByUid: owner.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const ref = await addDoc(collection(db, "notifications"), record);
  if (status === "SENT") {
    try {
      await mirrorOwnerNotificationToSupabase({
        id: ref.id,
        title: record.title,
        body: record.body,
        targetType: record.targetType,
        targetUid: record.targetUid,
        priority: record.priority,
        kind: payload.kind || "ALERT",
        releaseVersion: payload.releaseVersion || "",
        changesCount: payload.changesCount || 0,
        apkUrl: payload.apkUrl || "",
        apkVersionCode: payload.apkVersionCode || 0,
        sentAtMs: Date.now(),
      });
    } catch (e) {
      console.warn("Supabase notification mirror skipped:", e.message);
    }
  }
  await writeAuditLog({
    action: status === "SENT" ? "OWNER_SENT_NOTIFICATION" : "OWNER_CREATED_NOTIFICATION",
    targetUid: ref.id,
    reason: record.title,
    metadata: { mode, status, targetType: record.targetType, targetUid: record.targetUid },
  });
  return ref.id;
}

export async function updateNotification(notificationId, payload) {
  const mode = payload.mode || "INSTANT";
  const scheduledDate = payload.scheduledFor ? new Date(payload.scheduledFor) : null;
  const updates = {
    title: String(payload.title || "").trim().slice(0, 120),
    body: String(payload.body || "").trim().slice(0, 1000),
    targetType: payload.targetType === "USER" ? "USER" : "ALL",
    targetUid: payload.targetType === "USER" ? String(payload.targetUid || "") : "",
    targetLabel: String(payload.targetLabel || "All Users").slice(0, 120),
    mode,
    autoTrigger: mode === "AUTO" ? String(payload.autoTrigger || "WELCOME_ON_APPROVAL") : "",
    status: payload.status || (mode === "INSTANT" ? "SENT" : mode === "SCHEDULED" ? "SCHEDULED" : "ACTIVE"),
    scheduledFor: mode === "SCHEDULED" && scheduledDate ? Timestamp.fromDate(scheduledDate) : null,
    priority: payload.priority === "high" ? "high" : "normal",
    updatedAt: serverTimestamp(),
  };
  if (updates.status === "SENT") {
    updates.sentAt = serverTimestamp();
  }

  await updateDoc(doc(db, "notifications", notificationId), updates);
  if (updates.status === "SENT") {
    try {
      await mirrorOwnerNotificationToSupabase({
        id: notificationId,
        title: updates.title,
        body: updates.body,
        targetType: updates.targetType,
        targetUid: updates.targetUid,
        priority: updates.priority,
        kind: payload.kind || "ALERT",
        sentAtMs: Date.now(),
      });
    } catch (e) {
      console.warn("Supabase notification mirror skipped:", e.message);
    }
  } else {
    await deleteOwnerNotificationFromSupabase(notificationId);
  }
  await writeAuditLog({
    action: "OWNER_EDITED_NOTIFICATION",
    targetUid: notificationId,
    reason: updates.title,
    metadata: { mode, status: updates.status },
  });
}

export async function deleteNotification(notificationId, title = "") {
  await deleteDoc(doc(db, "notifications", notificationId));
  await deleteOwnerNotificationFromSupabase(notificationId);
  await writeAuditLog({
    action: "OWNER_DELETED_NOTIFICATION",
    targetUid: notificationId,
    reason: String(title || "Deleted notification").slice(0, 500),
  });
}

export async function dispatchDueScheduledNotifications() {
  const now = Date.now();
  const snap = await getDocs(query(collection(db, "notifications"), where("status", "==", "SCHEDULED")));
  let dispatched = 0;
  for (const d of snap.docs) {
    const data = d.data();
    const dueMs = data.scheduledFor?.toMillis ? data.scheduledFor.toMillis() : 0;
    if (dueMs > 0 && dueMs <= now) {
      await updateDoc(d.ref, {
        status: "SENT",
        sentAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      try {
        await mirrorOwnerNotificationToSupabase({
          id: d.id,
          title: data.title || "CodeBihin Alert",
          body: data.body || "",
          targetType: data.targetType || "ALL",
          targetUid: data.targetUid || "",
          priority: data.priority || "normal",
          kind: "ALERT",
          sentAtMs: now,
        });
      } catch (e) {
        console.warn("Supabase scheduled mirror skipped:", e.message);
      }
      await writeAuditLog({
        action: "OWNER_DISPATCHED_SCHEDULED_NOTIFICATION",
        targetUid: d.id,
        reason: data.title || "",
      });
      dispatched++;
    }
  }
  return dispatched;
}

export async function resyncNotificationsToSupabase(notifications = []) {
  let synced = 0;
  for (const n of notifications) {
    if (n.status !== "SENT") continue;
    const ms = n.sentAt?.toMillis?.() || n.updatedAt?.toMillis?.() || n.createdAt?.toMillis?.() || Date.now();
    await mirrorOwnerNotificationToSupabase({
      id: n.id,
      title: n.title || "CodeBihin Alert",
      body: n.body || "",
      targetType: n.targetType || "ALL",
      targetUid: n.targetUid || "",
      priority: n.priority || "normal",
      kind: n.kind || "ALERT",
      releaseVersion: n.releaseVersion || "",
      changesCount: n.changesCount || 0,
      apkUrl: n.apkUrl || "",
      apkVersionCode: n.apkVersionCode || 0,
      sentAtMs: ms,
    });
    synced++;
  }
  return synced;
}

/**
 * Publishes an OTA live update (and/or optional in-place APK upgrade pointer)
 * via Supabase `app_releases` + `owner_notifications` + Firestore `notifications`
 * so closed Android apps immediately receive a notification showing how many
 * parts updated live over the internet without uninstalling or reinstalling.
 */
export async function implementAppChanges({
  versionLabel,
  changeSummary = "",
  changedParts = [],
  configSnapshot = null,
  screensSnapshot = null,
  apkUrl = "",
  apkVersionCode = 0,
  mandatory = false,
}) {
  const owner = auth.currentUser;
  const now = Date.now();
  const relId = `rel_${now}`;
  const cleanVersion = String(versionLabel || `v2.8-live.${String(now).slice(-4)}`).trim().slice(0, 64);
  const parts = Array.isArray(changedParts) ? changedParts.filter(Boolean).slice(0, 30) : [];
  const summaryLines = String(changeSummary || "").split("\n").map((s) => s.trim()).filter(Boolean);
  const changesCount = Math.max(1, parts.length || summaryLines.length || 1);
  const rawApkUrl = String(apkUrl || "").trim();
  const safeApkUrl = normalizeDirectApkUrl(rawApkUrl);
  if (safeApkUrl && !safeApkUrl.startsWith("https://")) {
    throw new Error("APK download URL must start with https://");
  }
  const safeApkCode = safeApkUrl ? Math.max(0, Math.round(Number(apkVersionCode) || 0)) : 0;

  // Fetch latest live CB-LUCS config & CB-DIB screens if caller didn't pass snapshots
  let finalConfig = configSnapshot;
  let finalScreens = screensSnapshot;
  if (!finalConfig) {
    try {
      const cfgSnap = await getDoc(doc(db, "uiConfigs", "active"));
      if (cfgSnap.exists()) {
        const d = cfgSnap.data();
        const { updatedAt, ...plain } = d;
        finalConfig = { ...plain, publishedAtMs: now };
      }
    } catch {}
  }
  if (!finalScreens) {
    try {
      const scrSnap = await getDocs(collection(db, "ui_screens"));
      finalScreens = scrSnap.docs
        .map((d) => {
          const { updatedAt, ...plain } = d.data();
          return { ...plain, screenId: d.id };
        })
        .filter((s) => s.status === "PUBLISHED")
        .slice(0, 30);
    } catch { finalScreens = []; }
  }

  const releasePayload = await publishAppReleaseToSupabase({
    id: relId,
    versionLabel: cleanVersion,
    releaseSeq: now,
    changesCount,
    changeSummary: String(changeSummary || (parts.length ? `Updated: ${parts.join(", ")}` : "Live app configuration updated.")).trim(),
    changedParts: parts,
    configSnapshot: finalConfig || {},
    screensSnapshot: finalScreens || [],
    apkUrl: safeApkUrl,
    apkVersionCode: safeApkCode,
    mandatory,
    publishedAtMs: now,
  });

  const partsText = parts.length ? `\nParts updated (${changesCount}): ${parts.join(", ")}` : "";
  const bodyCore = String(changeSummary || "New live improvements are ready in CodeBihin.").trim();
  const modeNote = safeApkUrl
    ? "\nTap inside the app to update in place (no uninstall — chats stay safe)."
    : "\nUpdated live over the internet — no uninstall or reinstall needed!";
  const fullBody = `${bodyCore}${partsText}${modeNote}`.slice(0, 1450);
  const fullTitle = `CodeBihin Updated • ${cleanVersion} (${changesCount} ${changesCount === 1 ? "change" : "changes"})`.slice(0, 130);

  // Mirror notification to both Firestore AND Supabase (Walkie-Talkie live channel)
  let notifId = `upd_${now}`;
  try {
    const nRef = await addDoc(collection(db, "notifications"), {
      title: fullTitle.slice(0, 120),
      body: fullBody.slice(0, 1000),
      targetType: "ALL",
      targetUid: "",
      targetLabel: "All Users",
      mode: "INSTANT",
      autoTrigger: "",
      status: "SENT",
      kind: "UPDATE",
      releaseVersion: cleanVersion,
      changesCount,
      apkUrl: safeApkUrl,
      apkVersionCode: safeApkCode,
      scheduledFor: null,
      sentAt: serverTimestamp(),
      priority: "high",
      createdByUid: owner.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    notifId = nRef.id;
  } catch (e) {
    console.warn("Firestore update notification write skipped:", e.message);
  }

  await mirrorOwnerNotificationToSupabase({
    id: notifId,
    title: fullTitle,
    body: fullBody,
    targetType: "ALL",
    targetUid: "",
    priority: "high",
    kind: "UPDATE",
    releaseVersion: cleanVersion,
    changesCount,
    apkUrl: safeApkUrl,
    apkVersionCode: safeApkCode,
    sentAtMs: now,
  });

  await writeAuditLog({
    action: "OWNER_IMPLEMENTED_APP_UPDATE",
    targetUid: relId,
    reason: fullTitle,
    metadata: { versionLabel: cleanVersion, changesCount, parts, hasApk: Boolean(safeApkUrl), apkVersionCode: safeApkCode },
  });

  return { release: releasePayload, notifId, title: fullTitle, body: fullBody, changesCount };
}

export async function triggerStagedAppRelease(rel, mandatoryOverride = null) {
  if (!rel?.id) throw new Error("Missing release record");
  const owner = auth.currentUser;
  const now = Date.now();
  const isMandatory = typeof mandatoryOverride === "boolean" ? mandatoryOverride : Boolean(rel.mandatory);
  const updated = await triggerReadyReleaseInSupabase(rel.id, isMandatory);
  const cleanVersion = String(rel.version_label || "v2.8.2").trim();
  const parts = Array.isArray(rel.changed_parts) ? rel.changed_parts : [];
  const changesCount = Math.max(1, Number(rel.changes_count) || parts.length || 1);
  const safeApkUrl = normalizeDirectApkUrl(rel.apk_url || "");
  const safeApkCode = Number(rel.apk_version_code) || 0;

  const fullTitle = `New CodeBihin Update • ${cleanVersion} (Build ${safeApkCode})`.slice(0, 130);
  const fullBody = `${String(rel.change_summary || "New app version ready.").trim()}${parts.length ? `\nUpdated: ${parts.join(", ")}` : ""}\nTap Update in Notifications to install in place (chats stay safe).`.slice(0, 1450);

  let notifId = `upd_${now}`;
  try {
    const nRef = await addDoc(collection(db, "notifications"), {
      title: fullTitle.slice(0, 120),
      body: fullBody.slice(0, 1000),
      targetType: "ALL",
      targetUid: "",
      targetLabel: "All Users",
      mode: "INSTANT",
      autoTrigger: "",
      status: "SENT",
      kind: "UPDATE",
      releaseVersion: cleanVersion,
      changesCount,
      apkUrl: safeApkUrl,
      apkVersionCode: safeApkCode,
      scheduledFor: null,
      sentAt: serverTimestamp(),
      priority: "high",
      createdByUid: owner?.uid || "",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    notifId = nRef.id;
  } catch (e) {
    console.warn("Firestore triggered-release notification skipped:", e.message);
  }

  await mirrorOwnerNotificationToSupabase({
    id: notifId,
    title: fullTitle,
    body: fullBody,
    targetType: "ALL",
    targetUid: "",
    priority: "high",
    kind: "UPDATE",
    releaseVersion: cleanVersion,
    changesCount,
    apkUrl: safeApkUrl,
    apkVersionCode: safeApkCode,
    sentAtMs: now,
  });

  await writeAuditLog({
    action: "OWNER_TRIGGERED_STAGED_RELEASE",
    targetUid: rel.id,
    reason: fullTitle,
    metadata: { versionLabel: cleanVersion, apkVersionCode: safeApkCode, apkUrl: safeApkUrl, changesCount },
  });

  return updated || rel;
}

function normalizePhoneOptional(rawPhone) {
  const raw = String(rawPhone || "").trim();
  if (!raw) return null;
  const cleaned = raw.replace(/[^\d+]/g, "");
  const e164 = cleaned.startsWith("+") ? cleaned : `+91${cleaned.replace(/^0+/, "")}`;
  if (!/^\+[1-9]\d{6,14}$/.test(e164)) {
    throw new Error("Enter a valid mobile number (e.g. +919412345678 or 9412345678).");
  }
  const digits = e164.slice(1);
  const national = digits.startsWith("91") && digits.length === 12 ? digits.slice(2) : digits.slice(-10);
  return {
    e164,
    digits,
    national,
    phoneE164Masked: `${e164.slice(0, 3)}••••${e164.slice(-3)}`,
    phonePacket: national.slice(0, 2) || "00",
  };
}

/**
 * Owner Add User (100% free Spark mode, website-only, zero APK changes).
 * Uses a secondary Firebase App instance so the Owner stays signed in.
 * Rejects duplicate emails & duplicate mobile numbers, creates users/{uid}
 * via isSelf(uid) rules, then promotes to APPROVED via Owner privileges.
 */
export async function createOwnerVerifiedUser({
  displayName,
  email,
  password,
  phoneNumber = "",
  sendVerificationEmail = true,
  existingUsers = [],
}) {
  const owner = auth.currentUser;
  if (!owner) throw new Error("Owner session expired. Please sign in again.");

  const cleanName = String(displayName || "").trim();
  if (cleanName.length < 2 || cleanName.length > 80) {
    throw new Error("Full name must be between 2 and 80 characters.");
  }
  const cleanEmail = String(email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error("Enter a valid email address.");
  }
  const cleanPassword = String(password || "");
  if (cleanPassword.length < 6) {
    throw new Error("Password must be at least 6 characters.");
  }
  const phoneInfo = normalizePhoneOptional(phoneNumber);

  // 1) Duplicate checks against known users + live Firestore email query
  const dupEmailLocal = existingUsers.find((u) => String(u.email || "").trim().toLowerCase() === cleanEmail);
  if (dupEmailLocal) {
    throw new Error(`Duplicate email: ${cleanEmail} is already registered (${dupEmailLocal.displayName || dupEmailLocal.uid}).`);
  }
  const dupEmailSnap = await getDocs(query(collection(db, "users"), where("email", "==", cleanEmail)));
  if (!dupEmailSnap.empty) {
    throw new Error(`Duplicate email: ${cleanEmail} is already registered in CodeBihin.`);
  }
  if (phoneInfo) {
    const dupPhone = existingUsers.find((u) => {
      const existingDigits = String(u.phone || "").replace(/\D/g, "");
      if (!existingDigits) return false;
      const existingNational = existingDigits.startsWith("91") && existingDigits.length === 12
        ? existingDigits.slice(2)
        : existingDigits.slice(-10);
      return existingDigits === phoneInfo.digits || (phoneInfo.national.length === 10 && existingNational === phoneInfo.national);
    });
    if (dupPhone) {
      throw new Error(`Duplicate mobile number: ${phoneInfo.e164} is already assigned to ${dupPhone.displayName || dupPhone.email || dupPhone.uid}.`);
    }
  }

  // 2) Respect systemSettings/global (rules block self-create if registrationEnabled == false)
  let expectedStatus = "PENDING_APPROVAL";
  try {
    const sysSnap = await getDoc(doc(db, "systemSettings", "global"));
    if (sysSnap.exists()) {
      const sys = sysSnap.data();
      if (sys.registrationEnabled === false) {
        throw new Error("Registration Availability is currently OFF in System Settings. Temporarily enable it to add a user.");
      }
      // Newly created Auth user always has emailVerified=false; create as PENDING_APPROVAL
      // and immediately promote to APPROVED via primary Owner privileges below.
      expectedStatus = "PENDING_APPROVAL";
    }
  } catch (e) {
    if (String(e.message || "").includes("Registration Availability")) throw e;
  }

  // 3) Secondary Firebase App (keeps Owner authenticated in primary app)
  const secondaryName = "cb-owner-create-user";
  const secondaryApp = getApps().find((a) => a.name === secondaryName) || initializeApp(FIREBASE_CONFIG, secondaryName);
  const secondaryAuth = getAuth(secondaryApp);
  const secondaryDb = getFirestore(secondaryApp);

  let cred = null;
  let profileCreated = false;
  let verificationEmailSent = false;
  try {
    try {
      cred = await createUserWithEmailAndPassword(secondaryAuth, cleanEmail, cleanPassword);
    } catch (authErr) {
      if (authErr?.code === "auth/email-already-in-use") {
        throw new Error(`Duplicate email: ${cleanEmail} already exists in Firebase Authentication.`);
      }
      if (authErr?.code === "auth/weak-password") {
        throw new Error("Password is too weak. Use at least 6 characters.");
      }
      if (authErr?.code === "auth/invalid-email") {
        throw new Error("Enter a valid email address.");
      }
      throw authErr;
    }

    const newUid = cred.user.uid;
    const selfDoc = {
      uid: newUid,
      displayName: cleanName,
      email: cleanEmail,
      emailVerified: false,
      phoneVerified: false,
      accountStatus: expectedStatus,
      online: false,
      lastSeenMs: Date.now(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (phoneInfo) {
      selfDoc.phoneE164Masked = phoneInfo.phoneE164Masked;
      selfDoc.phonePacket = phoneInfo.phonePacket;
    }

    // Create users/{newUid} via secondary user (satisfies isSelf(uid) create rule)
    await setDoc(doc(secondaryDb, "users", newUid), selfDoc);
    profileCreated = true;

    // Immediately approve & store full mobile number via primary Owner privileges
    const ownerUpdates = {
      accountStatus: "APPROVED",
      displayName: cleanName,
      approvedByUid: owner.uid,
      approvedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (phoneInfo) {
      ownerUpdates.phone = phoneInfo.e164;
      ownerUpdates.phoneE164Masked = phoneInfo.phoneE164Masked;
      ownerUpdates.phonePacket = phoneInfo.phonePacket;
    }

    const batch = writeBatch(db);
    batch.update(doc(db, "users", newUid), ownerUpdates);
    batch.set(
      doc(db, "publicProfiles", newUid),
      {
        uid: newUid,
        displayName: cleanName,
        accountStatus: "APPROVED",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    await batch.commit();

    if (sendVerificationEmail) {
      try {
        await sendEmailVerification(cred.user);
        verificationEmailSent = true;
      } catch (verErr) {
        console.warn("Verification email skipped:", verErr?.message);
      }
    }

    await writeAuditLog({
      action: "OWNER_ADDED_USER",
      targetUid: newUid,
      reason: `Owner added & approved ${cleanEmail}`,
      metadata: {
        email: cleanEmail,
        displayName: cleanName,
        phoneAdded: Boolean(phoneInfo),
        verificationEmailSent,
      },
    });

    return {
      uid: newUid,
      email: cleanEmail,
      displayName: cleanName,
      phone: phoneInfo?.e164 || "",
      verificationEmailSent,
    };
  } catch (err) {
    if (cred?.user && !profileCreated) {
      try { await deleteUser(cred.user); } catch {}
    }
    throw err;
  } finally {
    try { await signOut(secondaryAuth); } catch {}
  }
}
