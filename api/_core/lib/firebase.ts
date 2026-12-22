import {
  applicationDefault,
  cert,
  getApps,
  initializeApp,
  type App,
  type ServiceAccount,
} from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getStorage, type Storage } from 'firebase-admin/storage';

let cachedApp: App | undefined;
let cachedProjectId: string | undefined;

function parseServiceAccountFromJson(raw: string): ServiceAccount {
  const trimmed = raw.trim();
  const jsonText = trimmed.startsWith('{')
    ? trimmed
    : Buffer.from(trimmed, 'base64').toString('utf8');
  const parsed = JSON.parse(jsonText) as Record<string, unknown>;
  const projectId =
    typeof parsed['project_id'] === 'string'
      ? parsed['project_id']
      : typeof parsed['projectId'] === 'string'
        ? parsed['projectId']
        : undefined;
  const clientEmail =
    typeof parsed['client_email'] === 'string'
      ? parsed['client_email']
      : typeof parsed['clientEmail'] === 'string'
        ? parsed['clientEmail']
        : undefined;
  const rawPrivateKey =
    typeof parsed['private_key'] === 'string'
      ? parsed['private_key']
      : typeof parsed['privateKey'] === 'string'
        ? parsed['privateKey']
        : undefined;

  if (!projectId || !clientEmail || !rawPrivateKey) {
    throw new Error(
      'FIREBASE_SERVICE_ACCOUNT_JSON must contain project_id, client_email, and private_key.',
    );
  }

  return {
    projectId,
    clientEmail,
    privateKey: rawPrivateKey.replace(/\\n/g, '\n'),
  };
}

export function getFirebaseAdminApp(): App {
  const existing = getApps()[0];
  if (existing) {
    cachedApp = existing;
    return existing;
  }

  const projectId = process.env.FIREBASE_PROJECT_ID?.trim();
  const saJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.trim();
  const storageBucket = process.env.FIREBASE_STORAGE_BUCKET?.trim();

  let app: App;
  if (saJson) {
    const serviceAccount = parseServiceAccountFromJson(saJson);
    app = initializeApp({
      credential: cert(serviceAccount),
      projectId: projectId || serviceAccount.projectId,
      ...(storageBucket ? { storageBucket } : {}),
    });
    cachedProjectId = projectId || serviceAccount.projectId;
  } else if (clientEmail && privateKey) {
    if (!projectId) {
      throw new Error(
        'FIREBASE_PROJECT_ID is required when using FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY.',
      );
    }
    app = initializeApp({
      credential: cert({
        projectId,
        clientEmail,
        privateKey: privateKey.replace(/\\n/g, '\n'),
      }),
      projectId,
      ...(storageBucket ? { storageBucket } : {}),
    });
    cachedProjectId = projectId;
  } else {
    app = initializeApp({
      credential: applicationDefault(),
      ...(projectId ? { projectId } : {}),
      ...(storageBucket ? { storageBucket } : {}),
    });
    cachedProjectId = projectId;
  }

  cachedApp = app;
  return app;
}

export function getFirebaseAdminAuth(): Auth {
  return getAuth(getFirebaseAdminApp());
}

export function getFirebaseFirestore(): Firestore {
  const db = getFirestore(getFirebaseAdminApp());
  return db;
}

export function getFirebaseAdminStorage(): Storage {
  return getStorage(getFirebaseAdminApp());
}

export function getConfiguredFirebaseProjectId(): string | undefined {
  return cachedProjectId ?? process.env.FIREBASE_PROJECT_ID?.trim();
}
