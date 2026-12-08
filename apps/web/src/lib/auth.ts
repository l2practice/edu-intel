import type { Auth, User } from "firebase/auth";
import { firebaseConfig } from "./config";

/** Firebase Auth (Google sign-in), loaded lazily so DEMO mode never touches Firebase. */
let authPromise: Promise<Auth> | null = null;

export function getFirebaseAuth(): Promise<Auth> {
  authPromise ??= (async () => {
    const [{ initializeApp }, { getAuth, browserLocalPersistence, setPersistence }] = await Promise.all([import("firebase/app"), import("firebase/auth")]);
    const app = initializeApp(firebaseConfig);
    const auth = getAuth(app);
    await setPersistence(auth, browserLocalPersistence);
    return auth;
  })();
  return authPromise;
}

export async function signInWithGoogle(): Promise<void> {
  const auth = await getFirebaseAuth();
  const { GoogleAuthProvider, signInWithPopup, signInWithRedirect } = await import("firebase/auth");
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  try {
    await signInWithPopup(auth, provider);
  } catch (e) {
    // Popups are blocked in some installed-PWA contexts (iOS) → fall back to redirect.
    if ((e as { code?: string }).code === "auth/popup-blocked" || (e as { code?: string }).code === "auth/operation-not-supported-in-this-environment") await signInWithRedirect(auth, provider);
    else throw e;
  }
}

export async function onUser(cb: (u: User | null) => void): Promise<() => void> {
  const auth = await getFirebaseAuth();
  const { onAuthStateChanged } = await import("firebase/auth");
  return onAuthStateChanged(auth, cb);
}

export async function idToken(forceRefresh = false): Promise<string | null> {
  const auth = await getFirebaseAuth();
  return auth.currentUser ? auth.currentUser.getIdToken(forceRefresh) : null;
}

/** Logout clears every trace of user data on this device. */
export async function signOutAndClear(): Promise<void> {
  try {
    const auth = await getFirebaseAuth();
    const { signOut } = await import("firebase/auth");
    await signOut(auth);
  } finally {
    await clearLocalData();
  }
}

export async function clearLocalData(): Promise<void> {
  try {
    sessionStorage.clear();
    for (const k of Object.keys(localStorage)) if (k.startsWith("eduintel:")) localStorage.removeItem(k);
  } catch {
    /* storage may be unavailable */
  }
  try {
    navigator.serviceWorker?.controller?.postMessage({ type: "clear" });
    if ("caches" in window) for (const k of await caches.keys()) await caches.delete(k);
  } catch {
    /* ignore */
  }
}
