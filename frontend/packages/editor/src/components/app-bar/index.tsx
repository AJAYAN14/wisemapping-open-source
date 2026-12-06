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
import { formatTooltip } from '../visualization-toolbar/utils';
import {
  buildFindInMapConfig,
  buildOutlineViewConfig,
  useFindInMapShortcut,
  useFindInMapState,
} from '../visualization-toolbar/mapViewActions';
import React, {
  ReactElement,
  useCallback,
  useEffect,
  useState,
  useRef,
  useMemo,
  useSyncExternalStore,
} from 'react';
import MaterialToolbar from '@mui/material/Toolbar';
import MaterialAppBar from '@mui/material/AppBar';
import Box from '@mui/material/Box';
import Divider from '@mui/material/Divider';
import Dialog from '@mui/material/Dialog';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import useMediaQuery from '@mui/material/useMediaQuery';
import { ToolbarMenuItem } from '../toolbar';
import ActionConfig from '../../classes/action/action-config';
import Editor from '../../classes/model/editor';
import Capability from '../../classes/action/capability';
import Tooltip from '@mui/material/Tooltip';
import UndoRoundedIcon from '@mui/icons-material/UndoRounded';
import RedoRoundedIcon from '@mui/icons-material/RedoRounded';
import RestoreRoundedIcon from '@mui/icons-material/RestoreRounded';
import SaveOutlinedIcon from '@mui/icons-material/SaveOutlined';
import IosShareRoundedIcon from '@mui/icons-material/IosShareRounded';
import StarRateRoundedIcon from '@mui/icons-material/StarRateRounded';
import StarBorderRoundedIcon from '@mui/icons-material/StarBorderRounded';
import ArrowBackIosNewRoundedIcon from '@mui/icons-material/ArrowBackIosNewRounded';
import MoreVertRoundedIcon from '@mui/icons-material/MoreVertRounded';
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import AccountTreeOutlinedIcon from '@mui/icons-material/AccountTreeOutlined';
import UndoAndRedo from '../action-widget/button/undo-and-redo';
import LogoTextBlackSvg from '../../../images/logo-text-black.svg';
import LogoTextOrangeSvg from '../../../images/logo-text-orange.svg';
import IconButton from '@mui/material/IconButton';
import { ToolbarActionType } from '../toolbar/ToolbarActionType';
import MapInfo from '../../classes/model/map-info';
import { useIntl } from 'react-intl';
import TextField from '@mui/material/TextField';
import { $notify } from '@wisemapping/mindplot';
import { useTheme } from '../../contexts/ThemeContext';
import { useTheme as useMuiTheme } from '@mui/material/styles';
import type { Theme } from '@mui/material/styles';
import {
  getFrostedGlassBar,
  getFrostedGlassCard,
  appleFontStack,
  applePressMixin,
} from '../../theme/appleDesign';
import { buildDeleteSelectionConfig, buildEditorPanelConfig } from '../editor-toolbar/configBuilder';
import NodePropertyBuilder from '../../classes/model/node-property-builder';
import LayoutSelector from '../action-widget/pane/layout-selector';
import { useSelection } from '../../hooks/useSelection';
import type { UploadTopicImageFn } from '../../hooks/useEditor';
import debounce from 'lodash/debounce';

interface AppBarProps {
  model: Editor | undefined;
  mapInfo: MapInfo;
  capability: Capability;
  onAction: (type: ToolbarActionType) => void;
  accountConfig?: React.ReactElement | undefined;
  uploadTopicImage?: UploadTopicImageFn | undefined;
  syncStatusSlot?: React.ReactNode;
}

const AppBar = ({
  model,
  mapInfo,
  capability,
  onAction,
  accountConfig,
  uploadTopicImage,
  syncStatusSlot,
}: AppBarProps): ReactElement => {
  const [isStarred, setIsStarred] = useState<undefined | boolean>(undefined);
  const [isEditingTitle, setIsEditingTitle] = useState<boolean>(false);
  const [editedTitle, setEditedTitle] = useState<string>(() => mapInfo.getTitle());
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [currentTitle, setCurrentTitle] = useState<string>(() => mapInfo.getTitle());
  const [overflowAnchor, setOverflowAnchor] = useState<HTMLElement | null>(null);
  const [layoutDialogOpen, setLayoutDialogOpen] = useState<boolean>(false);
  const findInMap = useFindInMapState(model);
  const canRename = !capability.isHidden('rename');

  // Another map: its title replaces the previous one. Adjusted while rendering, not in an effect,
  // so the bar never shows a frame of the previous map's title.
  const [seenMapInfo, setSeenMapInfo] = useState(mapInfo);
  if (mapInfo !== seenMapInfo) {
    setSeenMapInfo(mapInfo);
    const latestTitle = mapInfo.getTitle();
    setCurrentTitle(latestTitle);
    setEditedTitle(latestTitle);
  }

  // Renaming taken away mid-edit: the edit is discarded. Adjusted while rendering, like the above.
  if (!canRename && isEditingTitle) {
    setIsEditingTitle(false);
    setEditedTitle(currentTitle);
  }

  // Whether the map has loaded is designer state: read it from the designer, and listen for the
  // load (the designer may not be built yet, which reads as "not loaded").
  const subscribeToMapLoad = useCallback(
    (onChange: () => void): (() => void) => {
      let unsubscribeDesigner: (() => void) | undefined;
      const bindToCurrentDesigner = () => {
        unsubscribeDesigner?.();
        const designer = (() => {
          try {
            return model?.getDesigner();
          } catch {
            return undefined;
          }
        })();
        if (!designer) {
          unsubscribeDesigner = undefined;
          return;
        }
        designer.addEvent('loadSuccess', onChange);
        unsubscribeDesigner = () => {
          designer.removeEvent('loadSuccess', onChange);
        };
      };

      bindToCurrentDesigner();
      const modelWithChange = model as (Editor & {
        onDesignerChange?: (listener: () => void) => () => void;
      }) | undefined;
      const unsubscribeModel = modelWithChange?.onDesignerChange?.(() => {
        bindToCurrentDesigner();
        onChange();
      });

      return () => {
        unsubscribeDesigner?.();
        unsubscribeModel?.();
      };
    },
    [model],
  );
  const isMapLoaded = useSyncExternalStore(
    subscribeToMapLoad,
    () => model?.isMapLoadded() ?? false,
  );
  const inputRef = useRef<HTMLInputElement>(null);
  const intl = useIntl();
  const { mode, toggleMode } = useTheme();
  const muiTheme = useMuiTheme();
  const isCompactBar = useMediaQuery(muiTheme.breakpoints.down('md'), { noSsr: true });
  const selection = useSelection(model);

  useFindInMapShortcut(model, findInMap.setOpen, true);

  const hasSelection = selection.topicCount > 0 || selection.relationshipCount > 0;
  const showCenterFormatting =
    !isCompactBar &&
    !capability.isHidden('edition-toolbar') &&
    Boolean(model) &&
    selection.isMapLoaded &&
    hasSelection;

  const centerFormattingConfig = useMemo(() => {
    if (!showCenterFormatting || !model) {
      return [];
    }
    const items = buildEditorPanelConfig(model, intl, selection, uploadTopicImage).filter(
      (item) => !(item.disabled && item.disabled()),
    );
    const deleteAction = buildDeleteSelectionConfig(model, intl, selection, {
      testId: 'appbar-delete-topic-button',
      includeShortcutHint: true,
    });
    if (deleteAction) {
      items.push(deleteAction);
    }
    return items;
  }, [intl, model, selection, showCenterFormatting, uploadTopicImage]);

  const handleStarredOnClick = () => {
    const newStatus = !isStarred;
    mapInfo.updateStarred(newStatus).then(() => setIsStarred(newStatus));
  };

  const handleTitleClick = () => {
    if (!canRename) {
      return;
    }
    setIsEditingTitle(true);
    setEditedTitle(currentTitle);
  };

  const handleTitleSave = async () => {
    if (editedTitle.trim() === '' || editedTitle === currentTitle) {
      setIsEditingTitle(false);
      return;
    }

    setIsSaving(true);
    try {
      await mapInfo.updateTitle(editedTitle.trim());
      setCurrentTitle(editedTitle.trim());
      setIsEditingTitle(false);
      // Update the document title as well
      document.title = `${editedTitle.trim()} | WiseMapping`;
      // Show success notification
      $notify(
        intl.formatMessage({
          id: 'appbar.title-renamed',
          defaultMessage: 'Mindmap renamed',
        }),
      );
    } catch (error) {
      console.error(
        intl.formatMessage({
          id: 'appbar.error-saving-title',
          defaultMessage: 'Error saving',
        }),
        error,
      );
      // Revert to original title on error
      setEditedTitle(currentTitle);
    } finally {
      setIsSaving(false);
    }
  };

  const handleTitleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Enter') {
      handleTitleSave();
    } else if (event.key === 'Escape') {
      handleTitleCancel();
    }
  };

  const handleTitleCancel = () => {
    setIsEditingTitle(false);
    setEditedTitle(currentTitle);
  };

  // Focus input when editing starts
  useEffect(() => {
    if (isEditingTitle && inputRef.current) {
      const inputElement = inputRef.current.querySelector('input');
      if (inputElement) {
        inputElement.focus();
        // Position cursor at the end of the text instead of selecting all
        const length = inputElement.value.length;
        inputElement.setSelectionRange(length, length);
      }
    }
  }, [isEditingTitle]);

  // Debounced save handler - first save is immediate, subsequent saves within 5 seconds are debounced
  // First save executes immediately, intermediate saves are discarded (only the last save within 5 seconds executes)
  const handleDebouncedSave = useMemo(
    () =>
      debounce(
        () => {
          if (!model) {
            return;
          }
          model.save(true).catch((error) => {
            console.error('Save failed from app bar:', error);
          });
        },
        5000,
        { leading: true, trailing: true },
      ),
    [model],
  );

  // Cleanup debounced function on unmount
  useEffect(() => {
    return () => {
      handleDebouncedSave.cancel();
    };
  }, [handleDebouncedSave]);

  const readOnlyTitleField = (
    <TextField
      value={currentTitle}
      variant="outlined"
      size="small"
      onClick={canRename ? handleTitleClick : undefined}
      data-testid="app-bar-title"
      sx={{
        minWidth: 0,
        width: '100%',
        cursor: canRename ? 'pointer' : 'default',
        '& .MuiOutlinedInput-root': {
          fontSize: '0.95rem',
          fontWeight: 600,
          fontFamily: appleFontStack,
          minHeight: '2.125rem',
          borderRadius: '10px',
          backgroundColor: 'transparent',
          transition: 'background-color 150ms ease, border-color 150ms ease',
          '& .MuiOutlinedInput-notchedOutline': {
            borderColor: 'transparent',
            transition: 'border-color 150ms ease',
          },
          '&:hover': {
            backgroundColor: (theme) =>
              theme.palette.mode === 'dark' ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.04)',
          },
          '&:hover .MuiOutlinedInput-notchedOutline': {
            borderColor: canRename ? (theme) => theme.palette.divider : 'transparent',
          },
          '&.Mui-focused .MuiOutlinedInput-notchedOutline': {
            borderColor: 'transparent',
          },
        },
        '& .MuiOutlinedInput-input': {
          padding: '6px 12px',
          cursor: canRename ? 'pointer' : 'default',
        },
      }}
      slotProps={{
        input: { readOnly: true },
      }}
    />
  );

  const readOnlyTitleDisplay = canRename ? (
    <Tooltip
      title={intl.formatMessage({
        id: 'appbar.tooltip-rename',
        defaultMessage: 'Rename',
      })}
    >
      {readOnlyTitleField}
    </Tooltip>
  ) : (
    readOnlyTitleField
  );

  useEffect(() => {
    if (capability.isHidden('starred')) {
      return undefined;
    }
    // A late answer for a previous map must not overwrite the current one ...
    let active = true;
    mapInfo
      .isStarred()
      .then((value) => {
        if (active) {
          setIsStarred(value);
        }
      })
      .catch((e) => {
        console.error(`Unexpected error loading starred status-> ${e}`);
      });
    return () => {
      active = false;
    };
  }, [capability, mapInfo]);

  const leftConfig: (ActionConfig | undefined)[] = [
    {
      icon: <ArrowBackIosNewRoundedIcon sx={{ '&&': { fontSize: '17px' } }} />,
      tooltip: intl.formatMessage({
        id: 'appbar.back-to-map-list',
        defaultMessage: 'Back to maps list',
      }),
      'data-testid': 'app-bar-back-button',
      onClick: () => {
        onAction('back');
      },
    },
    {
      render: () => (
        <Box
          sx={{
            display: { xs: 'none', sm: 'flex' },
            alignItems: 'center',
            flexShrink: 0,
            ml: 0.5,
            mr: 0.25,
          }}
        >
          <img
            src={mode === 'light' ? LogoTextBlackSvg : LogoTextOrangeSvg}
            style={{ height: 24, width: 'auto', display: 'block' }}
            aria-label={intl.formatMessage({
              id: 'appbar.logo-aria-label',
              defaultMessage: 'WiseMapping Logo',
            })}
          />
        </Box>
      ),
      visible: !capability.isHidden('appbar-title'),
    },
    {
      render: () => (
        <Box
          sx={{
            ml: { xs: 0.25, sm: 0.75 },
            mr: { xs: 0.5, sm: 1.5 },
            display: 'flex',
            alignItems: 'center',
            minWidth: { xs: '56px', sm: '120px' },
            flex: { xs: '1 1 72px', sm: '0 1 auto' },
            maxWidth: { xs: '34dvw', sm: '260px', md: '380px' },
          }}
        >
          {isEditingTitle && canRename ? (
            <TextField
              ref={inputRef}
              value={editedTitle}
              onChange={(e) => setEditedTitle(e.target.value)}
              onKeyDown={handleTitleKeyDown}
              onBlur={handleTitleSave}
              variant="outlined"
              size="small"
              data-testid="app-bar-title"
              sx={{
                minWidth: 0,
                width: '100%',
                '& .MuiOutlinedInput-root': {
                  fontSize: '0.95rem',
                  fontWeight: 600,
                  fontFamily: appleFontStack,
                  minHeight: '2.125rem',
                  borderRadius: '10px',
                  border: (theme) => `1px solid ${theme.palette.primary.main}`,
                  boxShadow: (theme) =>
                    `0 0 0 3px ${
                      theme.palette.mode === 'dark'
                        ? 'rgba(2, 132, 199, 0.35)'
                        : 'rgba(2, 132, 199, 0.18)'
                    }`,
                  '& fieldset': {
                    border: 'none',
                  },
                },
                '& .MuiOutlinedInput-input': {
                  padding: '6px 12px',
                },
              }}
              disabled={isSaving}
            />
          ) : (
            readOnlyTitleDisplay
          )}
        </Box>
      ),
      visible: !capability.isHidden('appbar-title'),
    },
  ];

  const rightConfig: (ActionConfig | undefined)[] = [
    {
      render: () => (
        <UndoAndRedo
          configuration={{
            icon: <UndoRoundedIcon />,
            tooltip: formatTooltip(
              intl.formatMessage({ id: 'appbar.tooltip-undo', defaultMessage: 'Undo' }),
              'Z',
            ),
            onClick: () => {
              model!.getDesigner().undo();
            },
          }}
          disabledCondition={(event) => event.undoSteps > 0}
          model={model}
        />
      ),
      visible: !capability.isHidden('undo-changes'),
      disabled: () => !model?.isMapLoadded(),
    },
    {
      render: () => (
        <UndoAndRedo
          configuration={{
            icon: <RedoRoundedIcon />,
            tooltip: formatTooltip(
              intl.formatMessage({ id: 'appbar.tooltip-redo', defaultMessage: 'Redo' }),
              'Shift + Z',
            ),
            onClick: () => {
              model!.getDesigner().redo();
            },
          }}
          disabledCondition={(event) => event.redoSteps > 0}
          model={model}
        />
      ),
      visible: !capability.isHidden('redo-changes'),
      disabled: () => !model?.isMapLoadded(),
    },
    undefined,
    {
      icon: <SaveOutlinedIcon />,
      onClick: handleDebouncedSave,
      tooltip: formatTooltip(
        intl.formatMessage({ id: 'appbar.tooltip-save', defaultMessage: 'Save' }),
        'S',
      ),
      visible: !capability.isHidden('save'),
      disabled: () => !model?.isMapLoadded(),
    },
    {
      icon: <RestoreRoundedIcon />,
      onClick: () => {
        onAction('history');
      },
      tooltip: intl.formatMessage({
        id: 'appbar.tooltip-history',
        defaultMessage: 'Changes History',
      }),
      visible: !isCompactBar && !capability.isHidden('history'),
    },
    {
      icon: isStarred ? (
        <StarRateRoundedIcon sx={{ color: '#FDDA0D' }} />
      ) : (
        <StarBorderRoundedIcon />
      ),
      onClick: handleStarredOnClick,
      tooltip: intl.formatMessage({ id: 'appbar.tooltip-starred', defaultMessage: 'Starred' }),
      visible: !isCompactBar && !capability.isHidden('starred'),
      disabled: () => isStarred === undefined,
    },
    undefined,
    buildFindInMapConfig(model, intl, findInMap),
    buildOutlineViewConfig(model, capability, intl),
    {
      icon: <AccountTreeOutlinedIcon />,
      tooltip: intl.formatMessage({
        id: 'appbar.tooltip-change-layout',
        defaultMessage: '切换导图布局',
      }),
      options: [
        {
          render: (closeModal) => {
            const designer = model?.getDesigner();
            if (!designer) {
              return <div />;
            }
            const builder = new NodePropertyBuilder(designer);
            return <LayoutSelector closeModal={closeModal} layoutModel={builder.getLayoutModel()} />;
          },
        },
      ],
      visible: !isCompactBar && !capability.isHidden('layout'),
      disabled: () => !isMapLoaded,
    },
    ...(!isCompactBar ? [undefined] : []),
    {
      icon: <IosShareRoundedIcon />,
      onClick: () => {
        onAction('export');
      },
      tooltip: intl.formatMessage({ id: 'appbar.tooltip-export', defaultMessage: 'Export' }),
      visible: !isCompactBar && !capability.isHidden('export'),
      disabled: () => !isMapLoaded,
    },
    {
      icon: mode === 'dark' ? <LightModeOutlinedIcon /> : <DarkModeOutlinedIcon />,
      tooltip: intl.formatMessage({
        id: 'appbar.tooltip-theme-toggle',
        defaultMessage: 'Toggle Theme',
      }),
      visible: !isCompactBar,
      onClick: () => {
        toggleMode();
      },
    },
    {
      render: () => (
        <>
          <Tooltip
            title={intl.formatMessage({
              id: 'appbar.more-actions',
              defaultMessage: 'More actions',
            })}
          >
            <IconButton
              id="app-bar-more-button"
              aria-label={intl.formatMessage({
                id: 'appbar.more-actions',
                defaultMessage: 'More actions',
              })}
              aria-haspopup="menu"
              aria-expanded={Boolean(overflowAnchor)}
              aria-controls={overflowAnchor ? 'app-bar-overflow-menu' : undefined}
              data-testid="app-bar-more-button"
              onClick={(e) => setOverflowAnchor(e.currentTarget)}
            >
              <MoreVertRoundedIcon />
            </IconButton>
          </Tooltip>
          <Menu
            id="app-bar-overflow-menu"
            anchorEl={overflowAnchor}
            open={Boolean(overflowAnchor)}
            onClose={() => setOverflowAnchor(null)}
            elevation={0}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
            transformOrigin={{ vertical: 'top', horizontal: 'right' }}
            slotProps={{
              list: {
                'aria-labelledby': 'app-bar-more-button',
              },
              paper: {
                ...({ 'data-testid': 'app-bar-overflow-menu-paper' } as Record<string, string>),
                sx: (theme: Theme) => {
                  const isDark = theme.palette.mode === 'dark';
                  return {
                    ...getFrostedGlassCard(theme, '16px'),
                    mt: 1,
                    minWidth: 188,
                    p: '6px',
                    borderRadius: '16px',
                    transformOrigin: 'top right',
                    fontFamily: appleFontStack,
                    overflow: 'hidden',
                    '@media (forced-colors: active)': {
                      backgroundColor: 'Canvas',
                      color: 'CanvasText',
                      borderColor: 'ButtonBorder',
                    },
                    '& .MuiList-root': {
                      p: 0,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '2px',
                    },
                    '& .MuiMenuItem-root': {
                      borderRadius: '10px',
                      minHeight: '44px',
                      px: 1.5,
                      py: 1,
                      gap: 1.25,
                      fontSize: '0.92rem',
                      fontWeight: 500,
                      fontFamily: appleFontStack,
                      transition:
                        'background-color 140ms ease, transform 120ms cubic-bezier(0.2, 0, 0, 1)',
                      '&:hover': {
                        backgroundColor: isDark
                          ? 'rgba(255, 255, 255, 0.10)'
                          : 'rgba(0, 0, 0, 0.05)',
                      },
                      '&:active': {
                        transform: 'scale(0.98)',
                      },
                      '&:focus-visible': {
                        outline: `2px solid ${theme.palette.primary.main}`,
                        outlineOffset: '-2px',
                      },
                      '@media (prefers-reduced-motion: reduce)': {
                        transition: 'none',
                        '&:active': {
                          transform: 'none',
                        },
                      },
                    },
                    '& .MuiListItemIcon-root': {
                      minWidth: 'auto',
                      color: theme.palette.text.secondary,
                    },
                  };
                },
              },
            }}
          >
            {!capability.isHidden('history') && (
              <MenuItem
                onClick={() => {
                  setOverflowAnchor(null);
                  onAction('history');
                }}
              >
                <ListItemIcon>
                  <RestoreRoundedIcon fontSize="small" />
                </ListItemIcon>
                <ListItemText>
                  {intl.formatMessage({
                    id: 'appbar.tooltip-history',
                    defaultMessage: 'Changes History',
                  })}
                </ListItemText>
              </MenuItem>
            )}
            {!capability.isHidden('starred') && (
              <MenuItem
                disabled={isStarred === undefined}
                onClick={() => {
                  setOverflowAnchor(null);
                  handleStarredOnClick();
                }}
              >
                <ListItemIcon>
                  {isStarred ? (
                    <StarRateRoundedIcon fontSize="small" sx={{ color: '#FDDA0D' }} />
                  ) : (
                    <StarBorderRoundedIcon fontSize="small" />
                  )}
                </ListItemIcon>
                <ListItemText>
                  {intl.formatMessage({
                    id: 'appbar.tooltip-starred',
                    defaultMessage: 'Starred',
                  })}
                </ListItemText>
              </MenuItem>
            )}
            {!capability.isHidden('layout') && (
              <MenuItem
                disabled={!isMapLoaded}
                onClick={() => {
                  setOverflowAnchor(null);
                  setLayoutDialogOpen(true);
                }}
              >
                <ListItemIcon>
                  <AccountTreeOutlinedIcon fontSize="small" />
                </ListItemIcon>
                <ListItemText>
                  {intl.formatMessage({
                    id: 'appbar.tooltip-change-layout',
                    defaultMessage: '切换导图布局',
                  })}
                </ListItemText>
              </MenuItem>
            )}
            {!capability.isHidden('export') && (
              <MenuItem
                disabled={!isMapLoaded}
                onClick={() => {
                  setOverflowAnchor(null);
                  onAction('export');
                }}
              >
                <ListItemIcon>
                  <IosShareRoundedIcon fontSize="small" />
                </ListItemIcon>
                <ListItemText>
                  {intl.formatMessage({
                    id: 'appbar.tooltip-export',
                    defaultMessage: 'Export',
                  })}
                </ListItemText>
              </MenuItem>
            )}
            {(!capability.isHidden('history') ||
              !capability.isHidden('starred') ||
              !capability.isHidden('export')) && (
              <Divider
                sx={{
                  my: 0.5,
                  mx: 1,
                  borderColor: (theme) =>
                    theme.palette.mode === 'dark'
                      ? 'rgba(255, 255, 255, 0.10)'
                      : 'rgba(0, 0, 0, 0.08)',
                }}
              />
            )}
            <MenuItem
              onClick={() => {
                setOverflowAnchor(null);
                toggleMode();
              }}
            >
              <ListItemIcon>
                {mode === 'dark' ? (
                  <LightModeOutlinedIcon fontSize="small" />
                ) : (
                  <DarkModeOutlinedIcon fontSize="small" />
                )}
              </ListItemIcon>
              <ListItemText>
                {intl.formatMessage({
                  id: 'appbar.tooltip-theme-toggle',
                  defaultMessage: 'Toggle Theme',
                })}
              </ListItemText>
            </MenuItem>
          </Menu>
        </>
      ),
      visible: isCompactBar,
    },
    {
      // Renders nothing when no account configuration is provided.
      render: () => accountConfig,
      visible: !capability.isHidden('account'),
    },
  ];

  return (
    <>
      <MaterialAppBar
        role="menubar"
        position="absolute"
        color="transparent"
        data-canvas-inset="top"
        elevation={0}
        className="material-menubar"
        sx={{
          '&&': {
            ...getFrostedGlassBar(muiTheme),
          },
          fontFamily: appleFontStack,
          paddingTop: 'env(safe-area-inset-top, 0px)',
          '& .MuiToolbar-root': {
            backgroundColor: 'transparent',
            minHeight: '3rem',
            paddingLeft: 'max(8px, env(safe-area-inset-left, 0px))',
            paddingRight: 'max(8px, env(safe-area-inset-right, 0px))',
            gap: '2px',
            overflowX: 'auto',
            overflowY: 'hidden',
            scrollbarWidth: 'none',
            [muiTheme.breakpoints.up('sm')]: {
              paddingLeft: 'max(14px, env(safe-area-inset-left, 0px))',
              paddingRight: 'max(14px, env(safe-area-inset-right, 0px))',
              gap: '4px',
            },
          },
          '& .MuiDivider-vertical': {
            height: '16px',
            mx: { xs: '4px', sm: '6px' },
          },
          '& .MuiButtonBase-root': {
            minWidth: '34px',
            minHeight: '34px',
            padding: 0,
            marginX: 0,
            borderRadius: '10px',
            position: 'relative',
            flexShrink: 0,
            '& .MuiSvgIcon-root': {
              fontSize: '20px',
            },
            '&:focus-visible': {
              outline: `2px solid ${muiTheme.palette.primary.main}`,
              outlineOffset: '2px',
            },
            '@media (forced-colors: active)': {
              '&:focus-visible': {
                outline: '2px solid Highlight',
              },
            },
            ...applePressMixin,
            [muiTheme.breakpoints.up('sm')]: {
              minWidth: '36px',
              minHeight: '36px',
            },
            '@media (pointer: coarse)': {
              minWidth: '36px',
              minHeight: '36px',
              '&::after': {
                content: '""',
                position: 'absolute',
                inset: '-4px',
              },
              [muiTheme.breakpoints.up('sm')]: {
                minWidth: '44px',
                minHeight: '44px',
                '&::after': {
                  content: 'none',
                },
              },
            },
          },
        }}
      >
        <MaterialToolbar>
          {leftConfig.map((c, i) => (
            // eslint-disable-next-line @eslint-react/no-array-index-key -- fixed order
            <ToolbarMenuItem key={`left-${i}`} configuration={c} vertical={false} submenuVertical />
          ))}
          <Box sx={{ flexGrow: 1 }} />
          {centerFormattingConfig.length > 0 && (
            <>
              <Box
                role="group"
                aria-label={intl.formatMessage({
                  id: 'appbar.context-formatting-group',
                  defaultMessage: 'Topic formatting',
                })}
                data-testid="appbar-context-formatting"
                sx={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}
              >
                {centerFormattingConfig.map((c) => (
                  <ToolbarMenuItem
                    key={c.tooltip ?? ''}
                    configuration={c}
                    vertical={false}
                    submenuVertical
                  />
                ))}
              </Box>
              <Box sx={{ flexGrow: 1 }} />
            </>
          )}
          {syncStatusSlot}
          {rightConfig.map((c, i) => (
            <ToolbarMenuItem
              // eslint-disable-next-line @eslint-react/no-array-index-key -- fixed order, independent from selection
              key={`right-${i}`}
              configuration={c}
              vertical={false}
              submenuVertical
            />
          ))}
        </MaterialToolbar>
      </MaterialAppBar>
      {layoutDialogOpen && model?.getDesigner() && (
        <Dialog
          open={layoutDialogOpen}
          onClose={() => setLayoutDialogOpen(false)}
          slotProps={{
            paper: {
              sx: {
                backgroundColor: 'transparent',
                backgroundImage: 'none',
                boxShadow: 'none',
                overflow: 'visible',
              },
            },
          }}
        >
          <LayoutSelector
            closeModal={() => setLayoutDialogOpen(false)}
            layoutModel={new NodePropertyBuilder(model.getDesigner()).getLayoutModel()}
          />
        </Dialog>
      )}
    </>
  );
};

export default AppBar;
