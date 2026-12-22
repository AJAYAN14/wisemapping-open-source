/*
 *    Copyright [2007-2025] [wisemapping]
 *
 *   Licensed under WiseMapping Public License, Version 1.0 (the "License").
 *   It is basically the Apache License, Version 2.0 (the "License") plus the
 *   "powered by wisemapping" text requirement on every single page;
 *   you may not use this file except in compliance with the License.
 *   You may obtain a copy of the license at
 *
 *       https://github.com/wisemapping/wisemapping-open-source/blob/main/LICENSE.md
 *
 *   Unless required by applicable law or agreed to in writing, software
 *   distributed under the License is distributed on an "AS IS" BASIS,
 *   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 *   See the License for the specific language governing permissions and
 *   limitations under the License.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { createClient, type RealtimeChannel } from '@supabase/supabase-js';
import type { EditorConfiguration, PersistenceManager } from '@wisemapping/editor';
import AppConfig, { type FirebasePublicConfig } from '../classes/app-config';
import JwtTokenConfig from '../classes/jwt-token-config';
import queryClient from '../queryClient';
import { getOrInitFirebaseClientApp } from '../utils/firebase-client';

export type SyncStatus = 'synced' | 'syncing' | 'offline' | 'conflict';

export type ConflictState = {
  serverVersion: number;
};

type SyncEndpointResponse = {
  mapId: number;
  version: number;
  lastModificationTime: string;
  realtime:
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
      }
    | null;
};

type MapUpdatedBroadcast = {
  mapId?: number;
  version?: number;
  updatedAt?: string;
  clientId?: string;
};

type PersistenceSyncCapable = PersistenceManager & {
  getVersion?: (mapId?: string) => number | undefined;
  setVersion?: (mapId: string, version: number) => void;
  clearConflict?: (mapId: string) => void;
  isSaveInFlight?: () => boolean;
  addSaveStartListener?: (listener: (mapId: string) => void) => () => void;
  addSaveSuccessListener?: (
    listener: (info: { mapId: string; version: number | undefined }) => void,
  ) => () => void;
};

type EditorModel = NonNullable<EditorConfiguration['model']>;

type UseMapRealtimeSyncParams = {
  mapId: number;
  enabled: boolean;
  clientId: string;
  editorModel: EditorModel | undefined;
  isMapLoaded: boolean;
  persistenceManager: PersistenceManager;
  initialVersion?: number | undefined;
  onSessionExpired?: () => void;
};

const FALLBACK_POLL_INTERVAL_MS = 4000;
const INTERACTION_RETRY_INTERVAL_MS = 400;
const TOAST_DURATION_MS = 2600;

export function useMapRealtimeSync({
  mapId,
  enabled,
  clientId,
  editorModel,
  isMapLoaded,
  persistenceManager,
  initialVersion,
  onSessionExpired,
}: UseMapRealtimeSyncParams) {
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(() =>
    typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'synced',
  );
  const [syncToast, setSyncToast] = useState<string | null>(null);
  const [conflictState, setConflictState] = useState<ConflictState | null>(null);
  const [isResolvingConflict, setIsResolvingConflict] = useState(false);

  const localVersionRef = useRef<number>(initialVersion ?? 0);
  const applyingRef = useRef(false);
  const pendingRemoteVersionRef = useRef<number | null>(null);
  const pendingCheckAfterSaveRef = useRef(false);
  const conflictRef = useRef<ConflictState | null>(null);
  const toastTimerRef = useRef<number | undefined>(undefined);
  const interactionTimerRef = useRef<number | undefined>(undefined);
  const mountedRef = useRef(true);

  const editorModelRef = useRef(editorModel);
  editorModelRef.current = editorModel;
  const isMapLoadedRef = useRef(isMapLoaded);
  isMapLoadedRef.current = isMapLoaded;
  const persistenceRef = useRef(persistenceManager as PersistenceSyncCapable);
  persistenceRef.current = persistenceManager as PersistenceSyncCapable;
  const onSessionExpiredRef = useRef(onSessionExpired);
  onSessionExpiredRef.current = onSessionExpired;

  useEffect(() => {
    conflictRef.current = conflictState;
  }, [conflictState]);

  useEffect(() => {
    localVersionRef.current = initialVersion ?? 0;
    pendingRemoteVersionRef.current = null;
    pendingCheckAfterSaveRef.current = false;
    setConflictState(null);
    setSyncStatus(
      typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'synced',
    );
  }, [mapId, initialVersion]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (toastTimerRef.current !== undefined) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (interactionTimerRef.current !== undefined) {
        window.clearTimeout(interactionTimerRef.current);
      }
    };
  }, []);

  const showToast = useCallback((message: string) => {
    if (!mountedRef.current) {
      return;
    }
    setSyncToast(message);
    if (toastTimerRef.current !== undefined) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      if (mountedRef.current) {
        setSyncToast(null);
      }
    }, TOAST_DURATION_MS);
  }, []);

  const authHeaders = useCallback((): Record<string, string> => {
    const token = JwtTokenConfig.retreiveToken();
    const headers: Record<string, string> = {};
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    return headers;
  }, []);

  const fetchSyncState = useCallback(async (): Promise<SyncEndpointResponse | null> => {
    if (!AppConfig.isRestClient()) {
      return null;
    }
    const baseUrl = AppConfig.getApiBaseUrl();
    const response = await fetch(`${baseUrl}/api/restful/maps/${mapId}/sync`, {
      method: 'GET',
      headers: {
        ...authHeaders(),
        Accept: 'application/json',
      },
      cache: 'no-store',
    });
    if (response.status === 401 || response.status === 403) {
      onSessionExpiredRef.current?.();
      return null;
    }
    if (!response.ok) {
      throw new Error(`Sync status check failed: ${response.status}`);
    }
    return (await response.json()) as SyncEndpointResponse;
  }, [authHeaders, mapId]);

  const fetchLatestXml = useCallback(
    async (fallbackVersion: number): Promise<{ xml: string; version: number }> => {
      const baseUrl = AppConfig.getApiBaseUrl();
      const response = await fetch(`${baseUrl}/api/restful/maps/${mapId}/document/xml`, {
        method: 'GET',
        headers: {
          ...authHeaders(),
          Accept: 'application/xml',
        },
        cache: 'no-store',
      });
      if (response.status === 401 || response.status === 403) {
        onSessionExpiredRef.current?.();
        throw new Error('Session expired');
      }
      if (!response.ok) {
        throw new Error(`Fetch XML failed: ${response.status}`);
      }
      const headerRaw = response.headers.get('X-Mindmap-Version');
      const parsedHeader = headerRaw ? Number.parseInt(headerRaw, 10) : Number.NaN;
      const version =
        Number.isInteger(parsedHeader) && parsedHeader >= 1 ? parsedHeader : fallbackVersion;
      const xml = await response.text();
      return { xml, version };
    },
    [authHeaders, mapId],
  );

  const scheduleDeferredApplyRef = useRef<() => void>(() => undefined);

  const handleRemoteVersion = useCallback(
    async (serverVersion: number) => {
      if (!mountedRef.current || !enabled) {
        return;
      }
      if (!Number.isInteger(serverVersion) || serverVersion <= localVersionRef.current) {
        return;
      }

      const persistence = persistenceRef.current;
      if (persistence.isSaveInFlight?.()) {
        pendingCheckAfterSaveRef.current = true;
        return;
      }

      if (conflictRef.current) {
        setConflictState({ serverVersion: Math.max(conflictRef.current.serverVersion, serverVersion) });
        return;
      }

      const model = editorModelRef.current;
      if (!model || !isMapLoadedRef.current || !model.isMapLoadded()) {
        pendingRemoteVersionRef.current = Math.max(
          pendingRemoteVersionRef.current ?? 0,
          serverVersion,
        );
        return;
      }

      if (model.hasUnsavedChanges()) {
        model.haltSaving();
        setConflictState({ serverVersion });
        setSyncStatus('conflict');
        return;
      }

      if (model.isUserInteracting()) {
        pendingRemoteVersionRef.current = Math.max(
          pendingRemoteVersionRef.current ?? 0,
          serverVersion,
        );
        scheduleDeferredApplyRef.current();
        return;
      }

      if (applyingRef.current) {
        pendingRemoteVersionRef.current = Math.max(
          pendingRemoteVersionRef.current ?? 0,
          serverVersion,
        );
        return;
      }

      applyingRef.current = true;
      setSyncStatus('syncing');
      try {
        const { xml, version } = await fetchLatestXml(serverVersion);
        if (!mountedRef.current) {
          return;
        }
        const latestModel = editorModelRef.current;
        if (!latestModel || !latestModel.isMapLoadded()) {
          pendingRemoteVersionRef.current = Math.max(pendingRemoteVersionRef.current ?? 0, version);
          return;
        }
        if (latestModel.hasUnsavedChanges()) {
          latestModel.haltSaving();
          setConflictState({ serverVersion: version });
          setSyncStatus('conflict');
          return;
        }
        if (latestModel.isUserInteracting()) {
          pendingRemoteVersionRef.current = Math.max(pendingRemoteVersionRef.current ?? 0, version);
          setSyncStatus('synced');
          scheduleDeferredApplyRef.current();
          return;
        }

        await latestModel.reloadFromXml(String(mapId), xml, version);
        if (!mountedRef.current) {
          return;
        }
        localVersionRef.current = version;
        pendingRemoteVersionRef.current = null;
        setSyncStatus('synced');
        showToast('已同步最新内容');
        queryClient.invalidateQueries({ queryKey: ['maps', 'metadata', mapId] });
        queryClient.invalidateQueries({ queryKey: ['maps'] });
      } catch (err) {
        console.warn('[realtime-sync] Failed to apply remote map update:', err);
        if (mountedRef.current && !conflictRef.current) {
          setSyncStatus(
            typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'synced',
          );
        }
      } finally {
        applyingRef.current = false;
        const queued = pendingRemoteVersionRef.current;
        if (queued !== null && queued > localVersionRef.current && mountedRef.current) {
          if (!editorModelRef.current?.isUserInteracting() && !conflictRef.current) {
            pendingRemoteVersionRef.current = null;
            void handleRemoteVersion(queued);
          }
        }
      }
    },
    [enabled, fetchLatestXml, mapId, showToast],
  );

  scheduleDeferredApplyRef.current = () => {
    if (interactionTimerRef.current !== undefined) {
      return;
    }
    interactionTimerRef.current = window.setTimeout(() => {
      interactionTimerRef.current = undefined;
      if (!mountedRef.current) {
        return;
      }
      const queued = pendingRemoteVersionRef.current;
      if (queued === null || queued <= localVersionRef.current) {
        pendingRemoteVersionRef.current = null;
        return;
      }
      if (editorModelRef.current?.isUserInteracting()) {
        scheduleDeferredApplyRef.current();
        return;
      }
      pendingRemoteVersionRef.current = null;
      void handleRemoteVersion(queued);
    }, INTERACTION_RETRY_INTERVAL_MS);
  };

  // Flush any buffered remote version once the map finishes initial load.
  useEffect(() => {
    if (!enabled || !isMapLoaded) {
      return;
    }
    const queued = pendingRemoteVersionRef.current;
    if (queued !== null && queued > localVersionRef.current) {
      pendingRemoteVersionRef.current = null;
      void handleRemoteVersion(queued);
    }
  }, [enabled, isMapLoaded, handleRemoteVersion]);

  const checkServerVersion = useCallback(async () => {
    if (!enabled || !AppConfig.isRestClient()) {
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setSyncStatus('offline');
      return;
    }
    try {
      const state = await fetchSyncState();
      if (!state || !mountedRef.current) {
        return;
      }
      if (state.version > localVersionRef.current) {
        await handleRemoteVersion(state.version);
      } else if (!conflictRef.current && !persistenceRef.current.isSaveInFlight?.()) {
        setSyncStatus('synced');
      }
    } catch (err) {
      console.warn('[realtime-sync] Version check failed:', err);
    }
  }, [enabled, fetchSyncState, handleRemoteVersion]);

  // Listen to local save lifecycle on RESTPersistenceManager.
  useEffect(() => {
    if (!enabled) {
      return undefined;
    }
    const pm = persistenceManager as PersistenceSyncCapable;
    const unsubStart = pm.addSaveStartListener?.((savedMapId) => {
      if (savedMapId === String(mapId) && mountedRef.current && !conflictRef.current) {
        setSyncStatus('syncing');
      }
    });
    const unsubSuccess = pm.addSaveSuccessListener?.(({ mapId: savedMapId, version }) => {
      if (savedMapId !== String(mapId) || !mountedRef.current) {
        return;
      }
      if (typeof version === 'number' && version > localVersionRef.current) {
        localVersionRef.current = version;
      } else {
        localVersionRef.current += 1;
      }
      setConflictState(null);
      setSyncStatus('synced');
      if (pendingCheckAfterSaveRef.current) {
        pendingCheckAfterSaveRef.current = false;
        void checkServerVersion();
      }
    });
    return () => {
      unsubStart?.();
      unsubSuccess?.();
    };
  }, [enabled, mapId, persistenceManager, checkServerVersion]);

  const reportSaveConflict = useCallback(async () => {
    if (!enabled) {
      return;
    }
    editorModelRef.current?.haltSaving();
    let serverVersion = localVersionRef.current + 1;
    try {
      const state = await fetchSyncState();
      if (state && state.version >= serverVersion) {
        serverVersion = state.version;
      }
    } catch {
      // Fallback to localVersion + 1
    }
    if (!mountedRef.current) {
      return;
    }
    setConflictState({ serverVersion });
    setSyncStatus('conflict');
  }, [enabled, fetchSyncState]);

  const acceptRemote = useCallback(async () => {
    const model = editorModelRef.current;
    if (!model || isResolvingConflict) {
      return;
    }
    setIsResolvingConflict(true);
    setSyncStatus('syncing');
    try {
      const fallback = conflictRef.current?.serverVersion ?? localVersionRef.current + 1;
      const { xml, version } = await fetchLatestXml(fallback);
      await model.reloadFromXml(String(mapId), xml, version);
      if (!mountedRef.current) {
        return;
      }
      localVersionRef.current = version;
      pendingRemoteVersionRef.current = null;
      setConflictState(null);
      setSyncStatus('synced');
      showToast('已同步最新内容');
      queryClient.invalidateQueries({ queryKey: ['maps', 'metadata', mapId] });
      queryClient.invalidateQueries({ queryKey: ['maps'] });
    } catch (err) {
      console.error('[realtime-sync] Failed to accept remote version:', err);
      if (mountedRef.current) {
        setSyncStatus('conflict');
      }
    } finally {
      if (mountedRef.current) {
        setIsResolvingConflict(false);
      }
    }
  }, [fetchLatestXml, isResolvingConflict, mapId, showToast]);

  const overwriteRemote = useCallback(async () => {
    const model = editorModelRef.current;
    if (!model || isResolvingConflict) {
      return;
    }
    setIsResolvingConflict(true);
    setSyncStatus('syncing');
    try {
      const state = await fetchSyncState();
      const targetVersion = state?.version ?? conflictRef.current?.serverVersion ?? localVersionRef.current;
      const pm = persistenceRef.current;
      pm.setVersion?.(String(mapId), targetVersion);
      pm.clearConflict?.(String(mapId));
      model.resumeSaving();
      await model.save(false, { urgent: true });
      if (!mountedRef.current) {
        return;
      }
      const nextVersion = pm.getVersion?.(String(mapId)) ?? targetVersion + 1;
      localVersionRef.current = nextVersion;
      pendingRemoteVersionRef.current = null;
      setConflictState(null);
      setSyncStatus('synced');
      showToast('已用本地内容覆盖云端');
      queryClient.invalidateQueries({ queryKey: ['maps', 'metadata', mapId] });
      queryClient.invalidateQueries({ queryKey: ['maps'] });
    } catch (err) {
      console.error('[realtime-sync] Failed to overwrite remote version:', err);
      if (mountedRef.current) {
        setSyncStatus('conflict');
      }
    } finally {
      if (mountedRef.current) {
        setIsResolvingConflict(false);
      }
    }
  }, [fetchSyncState, isResolvingConflict, mapId, showToast]);

  // Main Realtime subscription + foreground/network catch-up + fallback polling.
  useEffect(() => {
    if (!enabled || !AppConfig.isRestClient()) {
      return undefined;
    }

    let cancelled = false;
    let channel: RealtimeChannel | undefined;
    let supabaseClient: ReturnType<typeof createClient> | undefined;
    let firestoreUnsub: (() => void) | undefined;
    let pollTimer: number | undefined;

    const startFallbackPolling = () => {
      if (pollTimer !== undefined || cancelled) {
        return;
      }
      pollTimer = window.setInterval(() => {
        if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
          return;
        }
        void checkServerVersion();
      }, FALLBACK_POLL_INTERVAL_MS);
    };

    const stopFallbackPolling = () => {
      if (pollTimer !== undefined) {
        window.clearInterval(pollTimer);
        pollTimer = undefined;
      }
    };

    const initRealtime = async () => {
      try {
        const syncState = await fetchSyncState();
        if (cancelled || !syncState) {
          return;
        }
        if (syncState.version > localVersionRef.current) {
          void handleRemoteVersion(syncState.version);
        }

        if (!syncState.realtime) {
          startFallbackPolling();
          return;
        }

        if (syncState.realtime.provider === 'firebase') {
          const fbRealtime = syncState.realtime;
          const { getFirestore, doc, onSnapshot } = await import('firebase/firestore');
          if (cancelled) {
            return;
          }
          const app = getOrInitFirebaseClientApp(fbRealtime.firebaseConfig);
          const db = getFirestore(app);
          const syncDocRef = doc(db, fbRealtime.collection, fbRealtime.docId);
          firestoreUnsub = onSnapshot(
            syncDocRef,
            (snapshot) => {
              if (cancelled) {
                return;
              }
              stopFallbackPolling();
              if (!conflictRef.current) {
                setSyncStatus(
                  typeof navigator !== 'undefined' && navigator.onLine === false
                    ? 'offline'
                    : 'synced',
                );
              }
              const payload = (snapshot.data() ?? {}) as MapUpdatedBroadcast;
              if (payload.clientId && payload.clientId === clientId) {
                return;
              }
              const nextVersion =
                typeof payload.version === 'number' ? payload.version : undefined;
              if (nextVersion !== undefined && nextVersion > localVersionRef.current) {
                void handleRemoteVersion(nextVersion);
              }
            },
            (err) => {
              console.warn('[realtime-sync] Firestore listener fallback to polling:', err);
              startFallbackPolling();
            },
          );
          return;
        }

        supabaseClient = createClient(syncState.realtime.url, syncState.realtime.anonKey, {
          auth: {
            persistSession: false,
            autoRefreshToken: false,
            detectSessionInUrl: false,
          },
        });

        channel = supabaseClient
          .channel(syncState.realtime.channel, {
            config: {
              broadcast: { self: false },
            },
          })
          .on('broadcast', { event: 'map_updated' }, (message) => {
            if (cancelled) {
              return;
            }
            const payload = (message?.['payload'] ?? {}) as MapUpdatedBroadcast;
            if (payload.clientId && payload.clientId === clientId) {
              return;
            }
            const nextVersion = typeof payload.version === 'number' ? payload.version : undefined;
            if (nextVersion !== undefined && nextVersion > localVersionRef.current) {
              void handleRemoteVersion(nextVersion);
            } else if (nextVersion === undefined) {
              void checkServerVersion();
            }
          })
          .subscribe((status) => {
            if (cancelled) {
              return;
            }
            if (status === 'SUBSCRIBED') {
              stopFallbackPolling();
              if (!conflictRef.current) {
                setSyncStatus(
                  typeof navigator !== 'undefined' && navigator.onLine === false
                    ? 'offline'
                    : 'synced',
                );
              }
            } else if (
              status === 'CHANNEL_ERROR' ||
              status === 'TIMED_OUT' ||
              status === 'CLOSED'
            ) {
              startFallbackPolling();
            }
          });
      } catch (err) {
        console.warn('[realtime-sync] Falling back to HTTP polling:', err);
        startFallbackPolling();
      }
    };

    void initRealtime();

    const handleVisibilityOrFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      void checkServerVersion();
    };
    const handleOnline = () => {
      if (!conflictRef.current) {
        setSyncStatus('synced');
      }
      void checkServerVersion();
    };
    const handleOffline = () => {
      setSyncStatus('offline');
    };

    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      cancelled = true;
      stopFallbackPolling();
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (firestoreUnsub) {
        firestoreUnsub();
        firestoreUnsub = undefined;
      }
      if (channel && supabaseClient) {
        void supabaseClient.removeChannel(channel);
      } else if (channel) {
        void channel.unsubscribe();
      }
    };
  }, [enabled, mapId, clientId, fetchSyncState, handleRemoteVersion, checkServerVersion]);

  return {
    syncStatus,
    syncToast,
    conflictState,
    isResolvingConflict,
    reportSaveConflict,
    acceptRemote,
    overwriteRemote,
    dismissToast: () => setSyncToast(null),
  };
}
