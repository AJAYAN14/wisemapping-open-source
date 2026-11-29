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
import { ReactElement } from 'react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import SvgIcon from '@mui/material/SvgIcon';
import type { SvgIconProps } from '@mui/material/SvgIcon';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import { styled } from '@mui/material/styles';
import { useIntl } from 'react-intl';
import type { LayoutType } from '@wisemapping/mindplot';
import NodeProperty from '../../../../classes/model/node-property';
import { appleFontStack } from '../../../../theme/appleDesign';
import {
  PaneCard,
  PaneHeader,
  PaneHeaderCloseButton,
  PaneHeaderTitle,
} from '../shared/StyledPane';

const LogicRightIcon = (props: SvgIconProps): ReactElement => (
  <SvgIcon {...props} viewBox="0 0 36 36">
    <rect x="3" y="14" width="11" height="8" rx="2" fill="currentColor" />
    <path
      d="M14 18H20M20 8V28M20 8H23M20 18H23M20 28H23"
      stroke="currentColor"
      strokeWidth="1.8"
      fill="none"
    />
    <rect x="23" y="5" width="10" height="6" rx="1.6" fill="currentColor" />
    <rect x="23" y="15" width="10" height="6" rx="1.6" fill="currentColor" />
    <rect x="23" y="25" width="10" height="6" rx="1.6" fill="currentColor" />
  </SvgIcon>
);

const MindmapLayoutIcon = (props: SvgIconProps): ReactElement => (
  <SvgIcon {...props} viewBox="0 0 36 36">
    <rect x="13" y="14" width="10" height="8" rx="2" fill="currentColor" />
    <path d="M13 18H7M7 10V26M7 10H5M7 26H5" stroke="currentColor" strokeWidth="1.8" fill="none" />
    <rect x="1.5" y="7.5" width="4" height="5" rx="1" fill="currentColor" />
    <rect x="1.5" y="15.5" width="4" height="5" rx="1" fill="currentColor" />
    <rect x="1.5" y="23.5" width="4" height="5" rx="1" fill="currentColor" />
    <path
      d="M23 18H29M29 10V26M29 10H31M29 26H31"
      stroke="currentColor"
      strokeWidth="1.8"
      fill="none"
    />
    <rect x="30.5" y="7.5" width="4" height="5" rx="1" fill="currentColor" />
    <rect x="30.5" y="15.5" width="4" height="5" rx="1" fill="currentColor" />
    <rect x="30.5" y="23.5" width="4" height="5" rx="1" fill="currentColor" />
  </SvgIcon>
);

const TreeLayoutIcon = (props: SvgIconProps): ReactElement => (
  <SvgIcon {...props} viewBox="0 0 36 36">
    <rect x="12" y="4" width="12" height="7" rx="2" fill="currentColor" />
    <path
      d="M18 11V17M7 17H29M7 17V22M18 17V22M29 17V22"
      stroke="currentColor"
      strokeWidth="1.8"
      fill="none"
    />
    <rect x="3" y="22" width="8" height="7" rx="1.8" fill="currentColor" />
    <rect x="14" y="22" width="8" height="7" rx="1.8" fill="currentColor" />
    <rect x="25" y="22" width="8" height="7" rx="1.8" fill="currentColor" />
  </SvgIcon>
);

const OptionList = styled(Box)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(1),
}));

const LayoutOptionButton = styled('button')<{ selected: boolean }>(({ theme, selected }) => {
  const isDark = theme.palette.mode === 'dark';
  const accent = isDark ? '#0A84FF' : '#007AFF';
  return {
    width: '100%',
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    padding: '10px 12px',
    borderRadius: '11px',
    border: `1.5px solid ${selected ? accent : isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(60, 60, 67, 0.14)'}`,
    backgroundColor: selected
      ? isDark
        ? 'rgba(10, 132, 255, 0.16)'
        : 'rgba(0, 122, 255, 0.08)'
      : isDark
        ? 'rgba(255, 255, 255, 0.03)'
        : 'rgba(0, 0, 0, 0.02)',
    color: theme.palette.text.primary,
    cursor: 'pointer',
    textAlign: 'left',
    fontFamily: appleFontStack,
    transition: 'background-color 140ms ease, border-color 140ms ease, transform 120ms ease',
    '&:hover': {
      backgroundColor: selected
        ? isDark
          ? 'rgba(10, 132, 255, 0.22)'
          : 'rgba(0, 122, 255, 0.12)'
        : isDark
          ? 'rgba(255, 255, 255, 0.07)'
          : 'rgba(0, 0, 0, 0.04)',
    },
    '&:active': {
      transform: 'scale(0.985)',
    },
    '&:focus-visible': {
      outline: `2px solid ${accent}`,
      outlineOffset: '2px',
    },
  };
});

type LayoutSelectorProps = {
  closeModal: () => void;
  layoutModel: NodeProperty<LayoutType>;
};

const LayoutSelector = ({ closeModal, layoutModel }: LayoutSelectorProps): ReactElement => {
  const intl = useIntl();
  const currentLayout = layoutModel.getValue() || 'logic';

  const options: Array<{
    id: LayoutType;
    name: string;
    description: string;
    icon: ReactElement;
  }> = [
    {
      id: 'logic',
      name: intl.formatMessage({
        id: 'layout.logic.name',
        defaultMessage: '逻辑图（右侧从上到下）',
      }),
      description: intl.formatMessage({
        id: 'layout.logic.description',
        defaultMessage: '中心主题在左侧，所有分支向右展开并按顺序从上往下排列。',
      }),
      icon: <LogicRightIcon sx={{ fontSize: 28 }} />,
    },
    {
      id: 'mindmap',
      name: intl.formatMessage({
        id: 'layout.mindmap.name',
        defaultMessage: '思维导图（左右平衡）',
      }),
      description: intl.formatMessage({
        id: 'layout.mindmap.description',
        defaultMessage: '以中心主题向左右两侧对称发散，适合头脑风暴。',
      }),
      icon: <MindmapLayoutIcon sx={{ fontSize: 28 }} />,
    },
    {
      id: 'tree',
      name: intl.formatMessage({
        id: 'layout.tree.name',
        defaultMessage: '组织架构图（竖向展开）',
      }),
      description: intl.formatMessage({
        id: 'layout.tree.description',
        defaultMessage: '自上而下逐层分支，适合层级架构展示。',
      }),
      icon: <TreeLayoutIcon sx={{ fontSize: 28 }} />,
    },
  ];

  const handleSelect = (layout: LayoutType) => {
    if (layout !== currentLayout) {
      layoutModel.setValue?.(layout);
    }
    closeModal();
  };

  return (
    <PaneCard>
      <PaneHeader>
        <PaneHeaderTitle>
          {intl.formatMessage({ id: 'layout-selector.title', defaultMessage: '导图布局' })}
        </PaneHeaderTitle>
        <PaneHeaderCloseButton
          size="small"
          aria-label={intl.formatMessage({ id: 'common.close', defaultMessage: '关闭' })}
          onClick={closeModal}
        >
          <CloseRoundedIcon />
        </PaneHeaderCloseButton>
      </PaneHeader>
      <OptionList role="radiogroup">
        {options.map((option) => {
          const isSelected = currentLayout === option.id;
          return (
            <LayoutOptionButton
              key={option.id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              selected={isSelected}
              onClick={() => handleSelect(option.id)}
            >
              <Box
                sx={(theme) => ({
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: isSelected
                    ? theme.palette.mode === 'dark'
                      ? '#0A84FF'
                      : '#007AFF'
                    : theme.palette.text.secondary,
                  flexShrink: 0,
                })}
              >
                {option.icon}
              </Box>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography
                  sx={{
                    fontSize: '0.84rem',
                    fontWeight: 600,
                    lineHeight: 1.3,
                    fontFamily: appleFontStack,
                  }}
                >
                  {option.name}
                </Typography>
                <Typography
                  sx={{
                    mt: 0.35,
                    fontSize: '0.74rem',
                    lineHeight: 1.4,
                    color: 'text.secondary',
                    fontFamily: appleFontStack,
                  }}
                >
                  {option.description}
                </Typography>
              </Box>
              {isSelected && (
                <CheckCircleRoundedIcon
                  sx={(theme) => ({
                    fontSize: 18,
                    color: theme.palette.mode === 'dark' ? '#0A84FF' : '#007AFF',
                    flexShrink: 0,
                  })}
                />
              )}
            </LayoutOptionButton>
          );
        })}
      </OptionList>
    </PaneCard>
  );
};

export default LayoutSelector;
