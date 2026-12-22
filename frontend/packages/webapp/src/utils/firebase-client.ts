import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import type { FirebasePublicConfig } from '../classes/app-config';

let cachedApp: FirebaseApp | undefined;
let cachedProjectId: string | undefined;

export function getOrInitFirebaseClientApp(config: FirebasePublicConfig): FirebaseApp {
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

export async function signInWithFirebaseGoogle(
  config: FirebasePublicConfig,
): Promise<FirebaseGoogleSignInResult> {
  const { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect } = await import(
    'firebase/auth'
  );
  const app = getOrInitFirebaseClientApp(config);
  const auth = getAuth(app);
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  try {
    const credential = await signInWithPopup(auth, provider);
    const idToken = await credential.user.getIdToken(true);
    return { mode: 'token', idToken };
  } catch (err) {
    const code = (err as { code?: string })?.code ?? '';
    if (
      code === 'auth/popup-blocked' ||
      code === 'auth/operation-not-supported-in-this-environment'
    ) {
      await signInWithRedirect(auth, provider);
      return { mode: 'redirecting' };
    }
    throw err;
  }
}

export async function consumeFirebaseRedirectIdToken(
  config: FirebasePublicConfig,
): Promise<string | null> {
  const { getAuth, getRedirectResult } = await import('firebase/auth');
  const app = getOrInitFirebaseClientApp(config);
  const auth = getAuth(app);
  const credential = await getRedirectResult(auth);
  if (!credential?.user) {
    return null;
  }
  return credential.user.getIdToken(true);
}

