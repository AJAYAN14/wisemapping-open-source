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
import React, { useCallback, use, useEffect, useMemo, useState, Suspense, useRef } from 'react';
import Editor, { useEditor, EditorLoadingSkeleton } from '@wisemapping/editor';
import type { EditorOptions } from '@wisemapping/editor';

import {
  PersistenceManager,
  RESTPersistenceManager,
  LocalStorageManager,
  MockPersistenceManager,
} from '@wisemapping/editor';
import type { PersistenceError, MapInfo } from '@wisemapping/editor';
import type { EditorRenderMode } from '@wisemapping/mindplot';
import { IntlProvider } from 'react-intl';
import { useTheme as useMuiTheme } from '@mui/material/styles';
import AppI18n, { Locales } from '../../classes/app-i18n';
import { useLocaleMessages } from '../../classes/app-i18n/messages';
import { useFetchAccount } from '../../classes/middleware';
import MapInfoImpl from '../../classes/editor-map-info';
import AppConfig from '../../classes/app-config';
import JwtTokenConfig from '../../classes/jwt-token-config';
import { useLoaderData, useNavigation, useSearchParams } from 'react-router';
import {
  DeferredEditorLoaderData,
  DeferredEditorLoadResult,
  EditorMetadata,
  PageModeType,
} from './loader';
import { leaveTo } from '../../utils/redirect';
import { ClientContext } from '../../classes/provider/client-context';
import { KeyboardContext } from '../../classes/provider/keyboard-context';
import SessionExpiredDialog from '../common-page/session-expired-dialog';
import VersionConflictDialog from './version-conflict-dialog';
import queryClient from '../../queryClient';
import type { EditorConfiguration, UploadTopicImageFn } from '@wisemapping/editor';
import { createThemeVariantStorage } from '../../services/createThemeVariantStorage';
import type { ActionType } from '../maps-page/action-chooser';
import { uploadBlobToMapAssets } from '../../utils/mapAssets';
import { buildMapEditPath, buildMapHistoryViewPath } from '../../utils/mapPath';
import { scheduleIdleMapsPreload } from '../../utils/editorPreload';
import { finishMapOpenTrace, type MapOpenTimingRecord } from '../../utils/mapOpenTiming';
import { useMapRealtimeSync, type SyncStatus } from '../../hooks/useMapRealtimeSync';

const escapeXmlAttr = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const buildFallbackMapXml = (mapId: number, title?: string): string => {
  const safeTitle = escapeXmlAttr((title || '新建导图').trim() || '新建导图');
  return `<map name="${mapId}" version="tango"><topic central="true" text="${safeTitle}" id="1" fontStyle=";;#ffffff;;;"></topic></map>`;
};

const buildPersistenceManagerForEditor = (
  mapId: number,
  mode: EditorRenderMode,
  setSessionExpired: (value: boolean) => void,
  onConflict: () => void,
  hid?: number,
  initialVersion?: number,
  fallbackTitle?: string,
  editorName?: string,
  clientId?: string,
): PersistenceManager => {
  let result: PersistenceManager;
  if (AppConfig.isRestClient()) {
    const baseUrl = AppConfig.getApiBaseUrl();

    // Fetch Token ...
    const token = JwtTokenConfig.retreiveToken();
    if (mode === 'edition-owner' || mode === 'edition-editor') {
      // Fetch JWT token ...

      result = new RESTPersistenceManager({
        documentUrl: `${baseUrl}/api/restful/maps/{id}/document`,
        revertUrl: `${baseUrl}/api/restful/maps/{id}/history/latest`,
        lockUrl: `${baseUrl}/api/restful/maps/{id}/lock`,
        jwt: token,
        version: initialVersion,
        clientId,
      });
    } else {
      result = new LocalStorageManager(
        `${baseUrl}/api/restful/maps/{id}/${hid ? `${hid}/` : ''}document/xml`,
        true,
        token,
      );
    }

    // Add session expiration & conflict handlers ....
    result.addErrorHandler((error: PersistenceError) => {
      if (error.errorType === 'auth') {
        setSessionExpired(true);
      } else if (error.errorType === 'conflict') {
        onConflict();
      }
    });
  } else {
    result = new MockPersistenceManager(buildFallbackMapXml(mapId, fallbackTitle), {
      ...(hid !== undefined ? { hid } : {}),
      ...(editorName ? { editorName } : {}),
    });
  }
  return result;
};

export type EditorPropsType = {
  hid?: number | undefined;
  pageMode: PageModeType;
  zoom?: number | undefined;
};

const ActionDispatcher = React.lazy(() => import('../maps-page/action-dispatcher'));

const isDeferredLoaderData = (
  data: EditorMetadata | DeferredEditorLoaderData | undefined,
): data is DeferredEditorLoaderData =>
  Boolean(
    data && typeof data === 'object' && ('metadataPromise' in data || 'editorMetadata' in data),
  );

const DeferredEditorGate = ({
  metadataPromise,
  ...props
}: EditorPropsType & {
  metadataPromise: Promise<DeferredEditorLoadResult>;
}): React.ReactElement => {
  const result = use(metadataPromise);

  useEffect(() => {
    if (result.redirectTo) {
      leaveTo(result.redirectTo);
    }
  }, [result.redirectTo]);

  if (!result.editorMetadata) {
    return <EditorLoadingSkeleton />;
  }

  return (
    <LoadedEditorPage
      {...props}
      mapId={result.editorMetadata.mapMetadata.id}
      editorMetadata={result.editorMetadata}
    />
  );
};

// While the router loads another page (leaving the editor, or another map), only the skeleton is
// shown. Deciding it here, before the editor's own hooks, keeps their order the same on every render.
const EditorPage = (props: EditorPropsType): React.ReactElement => {
  const navigation = useNavigation();
  const loaderData = useLoaderData() as EditorMetadata | DeferredEditorLoaderData | undefined;
  if (navigation.state === 'loading' || !loaderData) {
    return <EditorLoadingSkeleton />;
  }

  if (isDeferredLoaderData(loaderData)) {
    if (loaderData.editorMetadata) {
      return (
        <LoadedEditorPage
          {...props}
          mapId={loaderData.editorMetadata.mapMetadata.id}
          editorMetadata={loaderData.editorMetadata}
        />
      );
    }
    if (loaderData.metadataPromise) {
      return (
        <Suspense fallback={<EditorLoadingSkeleton />}>
          <DeferredEditorGate metadataPromise={loaderData.metadataPromise} {...props} />
        </Suspense>
      );
    }
    return <EditorLoadingSkeleton />;
  }

  return (
    <LoadedEditorPage
      {...props}
      mapId={loaderData.mapMetadata.id}
      editorMetadata={loaderData}
    />
  );
};

const LoadedEditorPage = ({
  mapId,
  pageMode,
  zoom,
  hid,
  editorMetadata,
}: EditorPropsType & { mapId: number; editorMetadata: EditorMetadata }): React.ReactElement => {
  const [activeDialog, setActiveDialog] = useState<ActionType>();
  const [exportTopicId, setExportTopicId] = useState<number | undefined>(undefined);
  const [sessionExpired, setSessionExpired] = useState<boolean>(false);
  const [versionConflict, setVersionConflict] = useState<boolean>(false);
  const mapInfoRef = useRef<MapInfoImpl | undefined>(undefined);
  const conflictCallbackRef = useRef<() => void>(() => setVersionConflict(true));
  const clientId = useMemo(
    () =>
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `wm-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    [mapId],
  );

  const account = useFetchAccount();
  const userLocale = AppI18n.getUserLocale(account?.locale);
  const intlLocale = useLocaleMessages(userLocale.code);
  const client = use(ClientContext);
  const { hotkeyEnabled } = use(KeyboardContext);
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';

  // Parse query parameter for theme
  const [searchParams] = useSearchParams();
  const themeParam = searchParams.get('theme');

  // If zoom has been define, overwrite the stored value.
  if (zoom) {
    editorMetadata.zoom = zoom;
  }

  // Prevent pinch-to-zoom on the editor page (Safari/iOS)
  // Using CSS touch-action is the modern standard approach for SPAs
  useEffect(() => {
    // Store original styles to restore on unmount
    const originalBodyTouchAction = document.body.style.touchAction;
    const originalHtmlTouchAction = document.documentElement.style.touchAction;

    // Apply touch-action to prevent pinch zoom
    document.body.style.touchAction = 'none';
    document.documentElement.style.touchAction = 'none';

    // Cleanup: restore original styles when component unmounts
    return () => {
      document.body.style.touchAction = originalBodyTouchAction;
      document.documentElement.style.touchAction = originalHtmlTouchAction;
    };
  }, []);

  const uploadTopicImage: UploadTopicImageFn | undefined = useMemo(() => {
    if (!AppConfig.isRestClient()) {
      return undefined;
    }
    return async (blob, _filename, size) => {
      const publicUrl = await uploadBlobToMapAssets(client, blob);
      if (publicUrl) {
        return {
          url: publicUrl,
          width: size?.width ?? 130,
          height: size?.height ?? 90,
        };
      }
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () =>
          typeof reader.result === 'string'
            ? resolve(reader.result)
            : reject(new Error('读取图片失败'));
        reader.onerror = () => reject(reader.error ?? new Error('读取图片失败'));
        reader.readAsDataURL(blob);
      });
      return {
        url: dataUrl,
        width: size?.width ?? 130,
        height: size?.height ?? 90,
      };
    };
  }, [client]);

  // Account loads asynchronously and should NOT block editor rendering.
  // AppI18n.getUserLocale() handles undefined account gracefully by falling back to default locale.
  const enableAppBar = pageMode !== 'view-private';
  const editorOptions: EditorOptions = {
    enableKeyboardEvents: hotkeyEnabled,
    locale: userLocale.code,
    mode: editorMetadata.editorMode,
    enableAppBar: enableAppBar,
    zoom: editorMetadata.zoom,
    ...(uploadTopicImage ? { uploadTopicImage } : {}),
    ...((themeParam === 'dark' || themeParam === 'light') && { initialThemeVariant: themeParam }),
    ...(editorMetadata.bootstrapXML !== undefined && { bootstrapXML: editorMetadata.bootstrapXML }),
  };

  const handleVersionConflict = useCallback(() => {
    conflictCallbackRef.current();
    queryClient.invalidateQueries({ queryKey: ['maps', 'metadata', mapId] });
    queryClient.invalidateQueries({ queryKey: ['maps', 'metadata-by-path'] });
  }, [mapId]);

  useEffect(() => {
    const folderPath = editorMetadata.mapMetadata.folderPath ?? '';
    const title = editorMetadata.mapMetadata.title;
    return () => {
      queryClient.invalidateQueries({ queryKey: ['maps', 'metadata', mapId] });
      queryClient.invalidateQueries({
        queryKey: ['maps', 'metadata-by-path', folderPath, title],
      });
      queryClient.invalidateQueries({ queryKey: ['maps'] });
    };
  }, [mapId, editorMetadata.mapMetadata.folderPath, editorMetadata.mapMetadata.title]);

  useEffect(() => scheduleIdleMapsPreload(), []);

  const editorName =
    account?.fullName?.trim() ||
    [account?.firstname, account?.lastname].filter(Boolean).join(' ') ||
    account?.firstname ||
    account?.email ||
    editorMetadata.mapMetadata.lastModificationBy ||
    editorMetadata.mapMetadata.creatorFullName;

  const persistence: PersistenceManager = useMemo(
    () =>
      buildPersistenceManagerForEditor(
        mapId,
        editorMetadata.editorMode,
        setSessionExpired,
        handleVersionConflict,
        hid,
        editorMetadata.mapMetadata.version,
        editorMetadata.mapMetadata.title,
        editorName,
        clientId,
      ),
    [
      mapId,
      editorMetadata.editorMode,
      handleVersionConflict,
      hid,
      editorMetadata.mapMetadata.version,
      editorMetadata.mapMetadata.title,
      editorName,
      clientId,
    ],
  );

  const handleTitleUpdated = useCallback(
    (newTitle: string) => {
      const folderPath = editorMetadata.mapMetadata.folderPath ?? '';
      editorMetadata.mapMetadata.title = newTitle;
      if (pageMode === 'edit') {
        const nextPath = buildMapEditPath(folderPath, newTitle);
        const nextUrl = `${nextPath}${window.location.search}${window.location.hash}`;
        window.history.replaceState(window.history.state, '', nextUrl);
      }
      queryClient.invalidateQueries({ queryKey: ['maps'] });
    },
    [editorMetadata, pageMode],
  );

  const existingMapInfo = mapInfoRef.current;
  if (!existingMapInfo || existingMapInfo.getId() !== mapId.toString()) {
    mapInfoRef.current = new MapInfoImpl(
      mapId,
      client,
      editorMetadata.mapMetadata.title,
      editorMetadata.mapMetadata.creatorFullName,
      editorMetadata.mapMetadata.isLocked,
      editorMetadata.mapMetadata.isLockedBy,
      editorMetadata.zoom,
      editorMetadata.mapMetadata.starred,
      handleTitleUpdated,
    );
  } else {
    existingMapInfo.setOnTitleUpdated(handleTitleUpdated);
    existingMapInfo.updateMetadata({
      locked: editorMetadata.mapMetadata.isLocked,
      starred: editorMetadata.mapMetadata.starred,
    });
  }
  const mapInfo: MapInfo = mapInfoRef.current!;

  const editorConfig: EditorConfiguration = useEditor({
    mapInfo,
    options: editorOptions,
    persistenceManager: persistence,
  });

  const mapTitle = mapInfo.getTitle();
  useEffect(() => {
    if (mapTitle) {
      document.title = `${mapTitle} | WiseMapping `;
    }
  }, [mapTitle]);

  const isMapLoaded = Boolean(editorConfig.model?.isMapLoadded());
  const syncEnabled =
    AppConfig.isRestClient() &&
    hid === undefined &&
    (pageMode === 'edit' || pageMode === 'view-private');
  const {
    syncStatus,
    syncToast,
    conflictState,
    isResolvingConflict,
    reportSaveConflict,
    acceptRemote,
    overwriteRemote,
    dismissToast,
  } = useMapRealtimeSync({
    mapId,
    enabled: syncEnabled,
    clientId,
    editorModel: editorConfig.model,
    isMapLoaded,
    persistenceManager: persistence,
    initialVersion: editorMetadata.mapMetadata.version,
    onSessionExpired: () => setSessionExpired(true),
  });

  useEffect(() => {
    if (syncEnabled) {
      conflictCallbackRef.current = () => {
        void reportSaveConflict();
      };
    } else {
      conflictCallbackRef.current = () => {
        setVersionConflict(true);
      };
    }
  }, [syncEnabled, reportSaveConflict]);

  const syncStatusMeta: Record<SyncStatus, { dot: string; label: string; title: string }> = {
    synced: { dot: '#34C759', label: '已同步', title: '跨端实时同步已连接' },
    syncing: { dot: '#007AFF', label: '同步中', title: '正在同步最新导图内容' },
    offline: { dot: '#8E8E93', label: '离线', title: '当前网络离线，恢复后将自动同步' },
    conflict: { dot: '#FF9F0A', label: '有冲突', title: '云端与本地同时有修改，请选择处理方式' },
  };
  const currentSyncMeta = syncStatusMeta[syncStatus];
  const syncStatusSlot = syncEnabled ? (
    <span
      data-testid="map-sync-status"
      data-sync-status={syncStatus}
      title={currentSyncMeta.title}
      aria-label={currentSyncMeta.title}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '5px',
        height: '24px',
        padding: '0 8px',
        marginRight: '4px',
        borderRadius: '999px',
        fontSize: '11.5px',
        fontWeight: 500,
        lineHeight: 1,
        whiteSpace: 'nowrap',
        flexShrink: 0,
        userSelect: 'none',
        color: isDark ? 'rgba(245, 245, 247, 0.85)' : 'rgba(60, 60, 67, 0.85)',
        background: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.045)',
        border: isDark ? '1px solid rgba(255, 255, 255, 0.1)' : '1px solid rgba(0, 0, 0, 0.06)',
      }}
    >
      <span
        style={{
          width: '6.5px',
          height: '6.5px',
          borderRadius: '50%',
          backgroundColor: currentSyncMeta.dot,
          flexShrink: 0,
        }}
      />
      <span>{currentSyncMeta.label}</span>
    </span>
  ) : undefined;

  const recordedPerfMapIdRef = useRef<number | undefined>(undefined);
  const [openPerfRecord, setOpenPerfRecord] = useState<MapOpenTimingRecord | undefined>(undefined);

  useEffect(() => {
    if (!isMapLoaded || recordedPerfMapIdRef.current === mapId) {
      return;
    }
    recordedPerfMapIdRef.current = mapId;
    let topicCount: number;
    try {
      topicCount = editorConfig.model?.getDesigner().getModel().getTopics().length ?? 0;
    } catch {
      topicCount = 0;
    }
    const targetPath =
      pageMode === 'edit'
        ? buildMapEditPath(
            editorMetadata.mapMetadata.folderPath,
            editorMetadata.mapMetadata.title,
          )
        : buildMapHistoryViewPath(
            editorMetadata.mapMetadata.folderPath,
            editorMetadata.mapMetadata.title,
            hid ?? 0,
          );
    const record = finishMapOpenTrace(targetPath, mapTitle || editorMetadata.mapMetadata.title, topicCount);
    if (record) {
      setOpenPerfRecord(record);
    }
  }, [
    isMapLoaded,
    mapId,
    pageMode,
    hid,
    mapTitle,
    editorConfig.model,
    editorMetadata.mapMetadata.folderPath,
    editorMetadata.mapMetadata.title,
  ]);

  useEffect(() => {
    if (!openPerfRecord) {
      return undefined;
    }
    const timer = window.setTimeout(() => setOpenPerfRecord(undefined), 5500);
    return () => window.clearTimeout(timer);
  }, [openPerfRecord]);

  const themeVariantStorage = useMemo(() => createThemeVariantStorage(), []);
  useEffect(() => () => themeVariantStorage.destroy?.(), [themeVariantStorage]);

  return (
    <IntlProvider
      locale={intlLocale.locale}
      defaultLocale={Locales.ZH.code}
      messages={intlLocale.messages}
    >
      <SessionExpiredDialog open={sessionExpired} />
      <VersionConflictDialog open={versionConflict} />
      <Editor
        config={editorConfig}
        syncStatusSlot={syncStatusSlot}
        onAction={(action) => {
          setExportTopicId(undefined);
          setActiveDialog(action);
        }}
        onExportTopic={(topicId) => {
          setExportTopicId(topicId);
          setActiveDialog('export');
        }}
        themeVariantStorage={themeVariantStorage}
      />
      {conflictState && (
        <div
          role="alert"
          data-testid="map-sync-conflict-banner"
          style={{
            position: 'fixed',
            top: 'calc(56px + env(safe-area-inset-top, 0px))',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 1350,
            maxWidth: 'min(540px, calc(100vw - 24px))',
            width: 'max-content',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: '10px',
            padding: '10px 14px',
            borderRadius: '14px',
            fontSize: '13px',
            fontWeight: 500,
            color: isDark ? '#F5F5F7' : '#1D1D1F',
            background: isDark ? 'rgba(38, 38, 42, 0.94)' : 'rgba(255, 255, 255, 0.94)',
            backdropFilter: 'blur(16px)',
            WebkitBackdropFilter: 'blur(16px)',
            border: isDark
              ? '1px solid rgba(255, 159, 10, 0.45)'
              : '1px solid rgba(255, 149, 0, 0.35)',
            boxShadow: isDark ? '0 8px 28px rgba(0, 0, 0, 0.48)' : '0 8px 28px rgba(0, 0, 0, 0.14)',
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}>
            <span
              style={{
                width: '8px',
                height: '8px',
                borderRadius: '50%',
                backgroundColor: '#FF9F0A',
                flexShrink: 0,
              }}
            />
            云端已有更新版本（v{conflictState.serverVersion}），本端也有未保存修改
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              data-testid="sync-conflict-accept-remote"
              disabled={isResolvingConflict}
              onClick={() => void acceptRemote()}
              style={{
                appearance: 'none',
                border: 'none',
                borderRadius: '8px',
                padding: '6px 11px',
                fontSize: '12.5px',
                fontWeight: 600,
                cursor: isResolvingConflict ? 'not-allowed' : 'pointer',
                backgroundColor: '#007AFF',
                color: '#FFFFFF',
                opacity: isResolvingConflict ? 0.65 : 1,
              }}
            >
              拉取云端最新
            </button>
            <button
              type="button"
              data-testid="sync-conflict-overwrite-remote"
              disabled={isResolvingConflict}
              onClick={() => void overwriteRemote()}
              style={{
                appearance: 'none',
                border: isDark ? '1px solid rgba(255,255,255,0.2)' : '1px solid rgba(0,0,0,0.16)',
                borderRadius: '8px',
                padding: '5px 10px',
                fontSize: '12.5px',
                fontWeight: 500,
                cursor: isResolvingConflict ? 'not-allowed' : 'pointer',
                backgroundColor: 'transparent',
                color: isDark ? '#F5F5F7' : '#1D1D1F',
                opacity: isResolvingConflict ? 0.65 : 1,
              }}
            >
              用本地覆盖云端
            </button>
          </span>
        </div>
      )}
      {syncToast && (
        <button
          type="button"
          data-testid="map-sync-toast"
          role="status"
          aria-live="polite"
          onClick={dismissToast}
          style={{
            appearance: 'none',
            position: 'fixed',
            left: '50%',
            transform: 'translateX(-50%)',
            bottom: 'max(18px, env(safe-area-inset-bottom, 0px))',
            zIndex: 1300,
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '6px 12px',
            borderRadius: '999px',
            fontSize: '12px',
            fontWeight: 500,
            color: isDark ? '#F5F5F7' : '#1D1D1F',
            background: isDark ? 'rgba(38, 38, 42, 0.88)' : 'rgba(255, 255, 255, 0.9)',
            backdropFilter: 'blur(12px)',
            WebkitBackdropFilter: 'blur(12px)',
            border: isDark ? '1px solid rgba(255, 255, 255, 0.14)' : '1px solid rgba(0, 0, 0, 0.08)',
            boxShadow: isDark ? '0 4px 16px rgba(0, 0, 0, 0.4)' : '0 4px 16px rgba(0, 0, 0, 0.1)',
            cursor: 'pointer',
            userSelect: 'none',
          }}
        >
          <span
            style={{
              width: '7px',
              height: '7px',
              borderRadius: '50%',
              backgroundColor: '#34C759',
              flexShrink: 0,
            }}
          />
          {syncToast}
        </button>
      )}
      {openPerfRecord && (
        <button
          type="button"
          data-testid="map-open-perf-badge"
          role="status"
          aria-live="polite"
          title={`总耗时 ${openPerfRecord.totalMs}ms | 路由 ${openPerfRecord.routeCommitMs}ms | 数据 ${openPerfRecord.metadataMs}ms (${openPerfRecord.cacheHit ? '命中预取' : '网络拉取'}${openPerfRecord.serverDbMs !== undefined ? `, DB ${openPerfRecord.serverDbMs}ms` : ''}) | 渲染 ${openPerfRecord.renderMs}ms | 节点 ${openPerfRecord.topicCount}`}
          onClick={() => setOpenPerfRecord(undefined)}
          style={{
            appearance: 'none',
            position: 'fixed',
            left: 'max(14px, env(safe-area-inset-left, 0px))',
            bottom: 'max(14px, env(safe-area-inset-bottom, 0px))',
            zIndex: 1200,
            padding: '5px 10px',
            borderRadius: '999px',
            fontSize: '11.5px',
            fontWeight: 500,
            fontVariantNumeric: 'tabular-nums',
            letterSpacing: '-0.01em',
            color: isDark ? 'rgba(245, 245, 247, 0.9)' : 'rgba(60, 60, 67, 0.88)',
            background: isDark ? 'rgba(38, 38, 42, 0.82)' : 'rgba(255, 255, 255, 0.78)',
            backdropFilter: 'blur(12px)',
            WebkitBackdropFilter: 'blur(12px)',
            border: isDark ? '1px solid rgba(255, 255, 255, 0.14)' : '1px solid rgba(0, 0, 0, 0.08)',
            boxShadow: isDark ? '0 2px 12px rgba(0, 0, 0, 0.35)' : '0 2px 10px rgba(0, 0, 0, 0.08)',
            cursor: 'pointer',
            userSelect: 'none',
          }}
        >
          打开耗时 {openPerfRecord.totalMs} ms ·{' '}
          {openPerfRecord.cacheHit
            ? `命中预取 · 渲染 ${openPerfRecord.renderMs} ms`
            : `数据 ${openPerfRecord.metadataMs} ms · 渲染 ${openPerfRecord.renderMs} ms`}
        </button>
      )}
      {activeDialog && (
        <Suspense fallback={<></>}>
          <ActionDispatcher
            action={activeDialog}
            onClose={() => {
              setActiveDialog(undefined);
              setExportTopicId(undefined);
            }}
            mapsId={[mapId]}
            pageMode={pageMode}
            exportTopicId={exportTopicId}
            designer={
              editorConfig.model?.isMapLoadded() ? editorConfig.model.getDesigner() : undefined
            }
            beforeRevert={async () => editorConfig.model?.stopSaving()}
          />
        </Suspense>
      )}
    </IntlProvider>
  );
};

export default EditorPage;
