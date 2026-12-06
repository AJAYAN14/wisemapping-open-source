import { createHmac } from 'node:crypto';
import { getJwtSecretBytes } from './env.js';
import { assertNotNemoTarget } from './env.js';

export interface RealtimeClientConfig {
  url: string;
  anonKey: string;
  channel: string;
}

export interface MapUpdateBroadcastPayload {
  mapId: number;
  version: number;
  updatedAt: string;
  clientId?: string;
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
 * Returns public client-safe Supabase Realtime connection parameters (`url`, `anonKey`, `channel`),
 * or `null` when Supabase Realtime env vars are not configured.
 * Never exposes `SUPABASE_SERVICE_ROLE_KEY`.
 */
export function getRealtimeClientConfig(
  uid: string,
  mapId: number,
  env: {
    DATABASE_URL?: string;
    SUPABASE_URL?: string;
    SUPABASE_ANON_KEY?: string;
  } = process.env,
): RealtimeClientConfig | null {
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
 * Best-effort HTTP broadcast to Supabase Realtime (`/realtime/v1/api/broadcast`).
 * Only emits lightweight version metadata (never mindmap XML).
 * Must never throw or fail a document save.
 */
export async function broadcastMapUpdate(
  uid: string,
  payload: MapUpdateBroadcastPayload,
  fetchImpl: typeof fetch = fetch,
  env: {
    DATABASE_URL?: string;
    SUPABASE_URL?: string;
    SUPABASE_SERVICE_ROLE_KEY?: string;
  } = process.env,
): Promise<boolean> {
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
            payload,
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
