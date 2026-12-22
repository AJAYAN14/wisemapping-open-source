import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import type { Auth, GoogleAuthProvider as GoogleAuthProviderType } from 'firebase/auth';
import type { FirebasePublicConfig } from '../classes/app-config';

let cachedApp: FirebaseApp | undefined;
let cachedProjectId: string | undefined;
let cachedAuthMod: typeof import('firebase/auth') | undefined;
let cachedAuth: Auth | undefined;
let cachedProvider: GoogleAuthProviderType | undefined;

export function getOrInitFirebaseClientApp(rawConfig: FirebasePublicConfig): FirebaseApp {
  // Same-origin auth handler (proxied via vercel.json /__/auth/*) avoids third-party storage
  // partitioning issues on redirect sign-in.
  const host = typeof window !== 'undefined' ? window.location.host : '';
  const config: FirebasePublicConfig =
    host && !/^(localhost|127\.0\.0\.1)/.test(host) ? { ...rawConfig, authDomain: host } : rawConfig;
  if (cachedApp && cachedProjectId === config.projectId) {
    return cachedApp;
  }
  const existing = getApps().find((app) => app.options.projectId === config.projectId);
  if (existing) {
    cachedApp = existing;
    cachedProjectId = config.projectId;
    return existing;
  }
  const app = initializeApp(config);
  cachedApp = app;
  cachedProjectId = config.projectId;
  return app;
}

/**
 * Preloads `firebase/auth`, initializes `Auth` and `GoogleAuthProvider`, so calling
 * `signInWithPopup` inside a click handler runs synchronously within the user gesture
 * (preventing browsers from blocking the popup).
 */
export async function preloadFirebaseAuth(config: FirebasePublicConfig): Promise<void> {
  if (!cachedAuthMod) {
    cachedAuthMod = await import('firebase/auth');
  }
  const app = getOrInitFirebaseClientApp(config);
  if (!cachedAuth || cachedAuth.app !== app) {
    cachedAuth = cachedAuthMod.getAuth(app);
  }
  if (!cachedProvider) {
    const provider = new cachedAuthMod.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    cachedProvider = provider;
  }
}

export type FirebaseGoogleSignInResult =
  | { mode: 'token'; idToken: string }
  | { mode: 'redirecting' };

export async function signInWithFirebaseGooglePopup(
  config: FirebasePublicConfig,
): Promise<string> {
  const result = await signInWithFirebaseGoogle(config);
  if (result.mode === 'redirecting') {
    throw new Error('正在跳转至 Google 登录页...');
  }
  return result.idToken;
}

export function signInWithFirebaseGoogle(
  config: FirebasePublicConfig,
): Promise<FirebaseGoogleSignInResult> {
  // Fast path: everything preloaded, call signInWithPopup SYNCHRONOUSLY inside click gesture!
  if (cachedAuthMod && cachedAuth && cachedProvider) {
    const mod = cachedAuthMod;
    const auth = cachedAuth;
    const provider = cachedProvider;
    // Full-page redirect: no popup, so nothing for the browser to block.
    return mod.signInWithRedirect(auth, provider).then(() => ({ mode: 'redirecting' as const }));
  }

  // Fallback path if clicked before preload finished
  return preloadFirebaseAuth(config).then(() => signInWithFirebaseGoogle(config));
}

export async function consumeFirebaseRedirectIdToken(
  config: FirebasePublicConfig,
): Promise<string | null> {
  await preloadFirebaseAuth(config);
  if (!cachedAuthMod || !cachedAuth) {
    return null;
  }
  const credential = await cachedAuthMod.getRedirectResult(cachedAuth);
  if (!credential?.user) {
    return null;
  }
  return credential.user.getIdToken(true);
}


