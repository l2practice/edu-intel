/** Public, build-time configuration. Nothing here is secret. */
export const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY as string | undefined,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined,
  appId: import.meta.env.VITE_FIREBASE_APP_ID as string | undefined,
};

export const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, "") ?? "";

/** Firebase sign-in can work before the Worker exists (lets the owner find their UID). */
export const firebaseReady = !!(firebaseConfig.apiKey && firebaseConfig.authDomain && firebaseConfig.projectId);
export const isConfigured = firebaseReady && !!API_BASE;
