/**
 * Public Firebase Web App configuration for existing project: codebihin-messaging.
 *
 * SECURITY NOTE:
 * This file contains ONLY public client configuration — NEVER service account keys,
 * Admin SDK credentials, KMS keys, or HMAC secrets.
 * All privileged owner actions are enforced by Cloud Functions v2 + Firestore Rules
 * requiring BOTH email_verified === true, email === "priyabratapatra2007@gmail.com",
 * AND the server-issued custom claim { owner: true }.
 */
export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyCp88tprBizX0-ta_ZM3dBoLBn1HJw9kHU",
  authDomain: "codebihin-messaging.firebaseapp.com",
  projectId: "codebihin-messaging",
  storageBucket: "codebihin-messaging.firebasestorage.app",
  messagingSenderId: "849465329627",
  appId: "1:849465329627:web:381e5a44d27ea9b65ac9fe",
};

export const AUTHORIZED_OWNER_EMAIL = "priyabratapatra2007@gmail.com";
export const SUPPORT_EMAIL = "admin@codebihin.in";
export const FIREBASE_SDK_VERSION = "10.14.1";
