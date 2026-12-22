import { createHmac } from 'node:crypto';
import {
  assertNotNemoTarget,
  getFirebasePublicConfig,
  getJwtSecretBytes,
  isFirebaseBackend,
  type FirebasePublicConfig,
} from './env.js';
import { getFirebaseFirestore } from './firebase.js';
import { FIRESTORE_COLLECTIONS } from './firestore-repo.js';

export type RealtimeClientConfig =
  | {
      provider?: 'supabase';
      url: string;
      anonKey: string;
      channel: string;
    }
  | {
      provider: 'firebase';
      firebaseConfig: FirebasePublicConfig;
      collection: string;
      docId: string;
    };

export interface MapUpdateBroadcastPayload {
  mapId: number;
  version: number;
  updatedAt: string;
  clientId?: string;
  ownerEmail?: string;
}

/**
 * Derives an unguessable, per-owner/per-map Supabase Realtime broadcast channel name
 * using HMAC-SHA256 over `${uid}:${mapId}` keyed by JWT_SECRET.
 */
export function deriveMapSyncChannel(uid: string, mapId: number): string {
  const digest = createHmac('sha256', getJwtSecretBytes())
    .update(`${uid}:${mapId}`)
    .digest('hex')
    .slice(0, 16);
  return `wm-map-${mapId}-${digest}`;
}

/**
 * Returns public client-safe Realtime connection parameters for the active backend
 * (Firebase Firestore `map_sync` doc config or Supabase Realtime channel config),
 * or `null` when realtime env vars are not configured.
 * Never exposes service account keys or `SUPABASE_SERVICE_ROLE_KEY`.
 */
export function getRealtimeClientConfig(
  uid: string,
  mapId: number,
  env: {
    DATA_BACKEND?: string;
    DATABASE_URL?: string;
    SUPABASE_URL?: string;
    SUPABASE_ANON_KEY?: string;
    FIREBASE_API_KEY?: string;
    FIREBASE_AUTH_DOMAIN?: string;
    FIREBASE_PROJECT_ID?: string;
    FIREBASE_STORAGE_BUCKET?: string;
    FIREBASE_MESSAGING_SENDER_ID?: string;
    FIREBASE_APP_ID?: string;
  } = process.env,
): RealtimeClientConfig | null {
  if (isFirebaseBackend(env)) {
    const firebaseConfig = getFirebasePublicConfig(env);
    if (!firebaseConfig) {
      return null;
    }
    return {
      provider: 'firebase',
      firebaseConfig,
      collection: FIRESTORE_COLLECTIONS.mapSync,
      docId: String(mapId),
    };
  }

  assertNotNemoTarget(env);
  const url = env.SUPABASE_URL?.trim();
  const anonKey = env.SUPABASE_ANON_KEY?.trim();
  if (!url || !anonKey) {
    return null;
  }
  return {
    url: url.replace(/\/+$/, ''),
    anonKey,
    channel: deriveMapSyncChannel(uid, mapId),
  };
}

/**
 * Best-effort map update notification for cross-device sync:
 * - On Firebase: writes lightweight metadata doc `map_sync/{mapId}` (never mindmap XML).
 * - On Supabase: HTTP broadcast to `/realtime/v1/api/broadcast`.
 * Must never throw or fail a document save.
 */
export async function broadcastMapUpdate(
  uid: string,
  payload: MapUpdateBroadcastPayload,
  fetchImpl: typeof fetch = fetch,
  env: {
    DATA_BACKEND?: string;
    DATABASE_URL?: string;
    SUPABASE_URL?: string;
    SUPABASE_SERVICE_ROLE_KEY?: string;
    FIREBASE_PROJECT_ID?: string;
  } = process.env,
): Promise<boolean> {
  if (isFirebaseBackend(env)) {
    try {
      const db = getFirebaseFirestore();
      await db
        .collection(FIRESTORE_COLLECTIONS.mapSync)
        .doc(String(payload.mapId))
        .set(
          {
            mapId: payload.mapId,
            ownerId: uid,
            ...(payload.ownerEmail ? { ownerEmail: payload.ownerEmail.trim().toLowerCase() } : {}),
            version: payload.version,
            updatedAt: payload.updatedAt,
            clientId: payload.clientId ?? null,
          },
          { merge: true },
        );
      return true;
    } catch (err) {
      console.warn(`[realtime] Firestore sync write error for map ${payload.mapId}:`, err);
      return false;
    }
  }

  try {
    assertNotNemoTarget(env);
    const supabaseUrl = env.SUPABASE_URL?.trim();
    const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    if (!supabaseUrl || !serviceRoleKey) {
      return false;
    }

    const endpoint = `${supabaseUrl.replace(/\/+$/, '')}/realtime/v1/api/broadcast`;
    const topic = deriveMapSyncChannel(uid, payload.mapId);
    const signal = typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(2500) : undefined;

    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messages: [
          {
            topic,
            event: 'map_updated',
            payload: {
              mapId: payload.mapId,
              version: payload.version,
              updatedAt: payload.updatedAt,
              ...(payload.clientId ? { clientId: payload.clientId } : {}),
            },
          },
        ],
      }),
      ...(signal ? { signal } : {}),
    });

    if (!response.ok) {
      console.warn(
        `[realtime] Broadcast failed for map ${payload.mapId} (status ${response.status}).`,
      );
      return false;
    }
    return true;
  } catch (err) {
    console.warn(`[realtime] Broadcast error for map ${payload.mapId}:`, err);
    return false;
  }
}
