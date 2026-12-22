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

export async function signInWithFirebaseGooglePopup(config: FirebasePublicConfig): Promise<string> {
  const { getAuth, GoogleAuthProvider, signInWithPopup } = await import('firebase/auth');
  const app = getOrInitFirebaseClientApp(config);
  const auth = getAuth(app);
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const credential = await signInWithPopup(auth, provider);
  return credential.user.getIdToken(true);
}
