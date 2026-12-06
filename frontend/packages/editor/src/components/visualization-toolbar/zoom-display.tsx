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
import { ReactElement, useCallback, useSyncExternalStore } from 'react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import Model from '../../classes/model/editor';
import { useSelection } from '../../hooks/useSelection';

/** The zoom a freshly opened map reports before the canvas exists. */
const DEFAULT_PERCENT = 100;

/**
 * Canvas zoom is stored as a scale where larger means further out, so the
 * displayed percentage is its reciprocal.
 */
export const toZoomPercent = (zoom: number | undefined): number => {
  if (!zoom || !Number.isFinite(zoom) || zoom <= 0) {
    return DEFAULT_PERCENT;
  }
  return Math.floor((1 / zoom) * DEFAULT_PERCENT);
};

type ZoomDisplayProps = {
  model: Model;
};

/**
 * The zoom percentage in the visualization toolbar.
 *
 * Its own component with its own subscription, because the canvas fires
 * `update` on every mousemove of a pan. That event used to drive a `setState`
 * in `useEditor`, re-rendering the whole editor -- app bar, both toolbars, the
 * widget popover -- once per frame of every drag, purely so this number could
 * stay current. Now only this leaf re-renders.
 */
const readPercent = (model: Model): number => {
  try {
    return toZoomPercent(model.getDesigner().getWorkSpace()?.getZoom());
  } catch {
    return DEFAULT_PERCENT;
  }
};

export const ZoomDisplay = ({ model }: ZoomDisplayProps): ReactElement => {
  // The canvas only exists once the map has loaded, and `isMapLoadded()` is
  // mutable designer state rather than a React value -- so without this as a
  // subscription dependency the subscription below would be attempted once,
  // before there was anything to subscribe to, and never retried.
  const { isMapLoaded } = useSelection(model);

  const subscribe = useCallback(
    (onChange: () => void): (() => void) => {
      let unsubscribeScreen: (() => void) | undefined;
      const bindToCurrentScreen = () => {
        unsubscribeScreen?.();
        const screenManager = (() => {
          try {
            return isMapLoaded ? model.getDesigner().getWorkSpace()?.getScreenManager() : undefined;
          } catch {
            return undefined;
          }
        })();
        if (!screenManager) {
          unsubscribeScreen = undefined;
          return;
        }
        screenManager.addEvent('update', onChange);
        unsubscribeScreen = () => {
          screenManager.removeEvent('update', onChange);
        };
      };

      bindToCurrentScreen();
      const modelWithChange = model as Model & {
        onDesignerChange?: (listener: () => void) => () => void;
      };
      const unsubscribeModel = modelWithChange.onDesignerChange?.(() => {
        bindToCurrentScreen();
        onChange();
      });

      return () => {
        unsubscribeScreen?.();
        unsubscribeModel?.();
      };
    },
    [model, isMapLoaded],
  );
  // A number: the same zoom is the same snapshot, so a pan that keeps the zoom does not re-render.
  const percent = useSyncExternalStore(subscribe, () => readPercent(model));

  return (
    <Box
      sx={{
        px: { xs: 0.75, sm: 1 },
        mx: '2px',
        height: 26,
        minWidth: { xs: 42, sm: 46 },
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: '9999px',
        backgroundColor: (theme) =>
          theme.palette.mode === 'dark' ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.05)',
      }}
    >
      <Typography
        variant="caption"
        data-testid="zoom-percent"
        sx={{
          fontFamily:
            '-apple-system, BlinkMacSystemFont, "SF Pro Rounded", "SF Pro Text", system-ui, sans-serif',
          fontFeatureSettings: '"tnum" 1, "cv05" 1',
          fontSize: '0.75rem',
          fontWeight: 700,
          lineHeight: 1.2,
          color: 'text.secondary',
          userSelect: 'none',
        }}
      >
        {percent}%
      </Typography>
    </Box>
  );
};

export default ZoomDisplay;
