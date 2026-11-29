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

import React from 'react';
import Box from '@mui/material/Box';
import { useTheme } from '@mui/material/styles';
import {
  AppBarDivider,
  AppBarIconSkeleton,
  AppBarLeft,
  AppBarLogoSkeleton,
  AppBarRight,
  AppBarSkeleton,
  AppBarTitleSkeleton,
  AppBarToolbar,
  BranchGroup,
  BranchSide,
  CanvasSkeleton,
  CentralNodeSkeleton,
  CompactOnlyGroup,
  ConnectorsSvg,
  DesktopOnlyGroup,
  DockButtonSkeleton,
  DockDivider,
  DockZoomPillSkeleton,
  LoadingContainer,
  MainNodeSkeleton,
  MindmapStage,
  SubNodeSkeleton,
  SubNodesColumn,
  ZoomToolbarSkeleton,
} from './styled';

/**
 * Loading skeleton that mirrors the Apple-design editor chrome (frosted AppBar,
 * Prism-tinted mindmap silhouette, and pill-shaped bottom visualization dock).
 */
const EditorLoadingSkeleton: React.FC = () => {
  const theme = useTheme();
  const isDark = theme.palette.mode === 'dark';
  const primaryBranchStroke = isDark ? 'rgba(64, 156, 255, 0.24)' : 'rgba(0, 122, 255, 0.18)';
  const secondaryBranchStroke = isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.10)';

  return (
    <LoadingContainer aria-busy="true">
      {/* Floating Frosted Top AppBar */}
      <AppBarSkeleton>
        <AppBarToolbar>
          <AppBarLeft>
            <AppBarIconSkeleton animation="wave" variant="rounded" />
            <AppBarLogoSkeleton animation="wave" variant="rounded" />
            <AppBarTitleSkeleton animation="wave" variant="rounded" />
          </AppBarLeft>

          <Box sx={{ flexGrow: 1 }} />

          <AppBarRight>
            {/* Undo / Redo */}
            <AppBarIconSkeleton animation="wave" variant="rounded" />
            <AppBarIconSkeleton animation="wave" variant="rounded" />
            <AppBarDivider />

            {/* Save (+ History / Starred on md+) */}
            <AppBarIconSkeleton animation="wave" variant="rounded" />
            <DesktopOnlyGroup>
              <AppBarIconSkeleton animation="wave" variant="rounded" />
              <AppBarIconSkeleton animation="wave" variant="rounded" />
            </DesktopOnlyGroup>
            <AppBarDivider />

            {/* Find / Outline / Layout */}
            <AppBarIconSkeleton animation="wave" variant="rounded" />
            <AppBarIconSkeleton animation="wave" variant="rounded" />
            <DesktopOnlyGroup>
              <AppBarIconSkeleton animation="wave" variant="rounded" />
            </DesktopOnlyGroup>

            {/* Export / Theme on md+, or Overflow trigger on compact screens */}
            <DesktopOnlyGroup>
              <AppBarDivider />
              <AppBarIconSkeleton animation="wave" variant="rounded" />
              <AppBarIconSkeleton animation="wave" variant="rounded" />
            </DesktopOnlyGroup>
            <CompactOnlyGroup>
              <AppBarIconSkeleton animation="wave" variant="rounded" />
            </CompactOnlyGroup>
          </AppBarRight>
        </AppBarToolbar>
      </AppBarSkeleton>

      {/* Canvas Area with Right-Expanding Logic Chart Silhouette */}
      <CanvasSkeleton>
        <MindmapStage>
          <ConnectorsSvg viewBox="-237 -104 474 208" aria-hidden="true">
            {/* Central -> Right Main Topics (rounded elbow connectors) */}
            <path
              d="M -53 0 H -25 Q -19 0 -19 -6 V -67 Q -19 -73 -13 -73 H 3"
              fill="none"
              stroke={primaryBranchStroke}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M -53 0 H 3"
              fill="none"
              stroke={primaryBranchStroke}
              strokeWidth="2"
              strokeLinecap="round"
            />
            <path
              d="M -53 0 H -25 Q -19 0 -19 6 V 67 Q -19 73 -13 73 H 3"
              fill="none"
              stroke={primaryBranchStroke}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {/* Right Main 1 -> SubTopics */}
            <path
              d="M 119 -73 H 128 Q 133 -73 133 -78 V -86 Q 133 -91 138 -91 H 147"
              fill="none"
              stroke={secondaryBranchStroke}
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M 119 -73 H 128 Q 133 -73 133 -68 V -60 Q 133 -55 138 -55 H 147"
              fill="none"
              stroke={secondaryBranchStroke}
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {/* Right Main 2 -> SubTopic */}
            <path
              d="M 119 0 H 147"
              fill="none"
              stroke={secondaryBranchStroke}
              strokeWidth="1.5"
              strokeLinecap="round"
            />

            {/* Right Main 3 -> SubTopics */}
            <path
              d="M 119 73 H 128 Q 133 73 133 68 V 60 Q 133 55 138 55 H 147"
              fill="none"
              stroke={secondaryBranchStroke}
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M 119 73 H 128 Q 133 73 133 78 V 86 Q 133 91 138 91 H 147"
              fill="none"
              stroke={secondaryBranchStroke}
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </ConnectorsSvg>

          {/* Central Topic on Left */}
          <CentralNodeSkeleton animation="wave" variant="rounded" />

          {/* Right-Expanding Branches (Top to Bottom) */}
          <BranchSide sx={{ ml: '56px', width: '234px' }}>
            <BranchGroup>
              <MainNodeSkeleton animation="wave" variant="rounded" width={116} />
              <SubNodesColumn>
                <SubNodeSkeleton animation="wave" variant="rounded" width={90} />
                <SubNodeSkeleton animation="wave" variant="rounded" width={74} />
              </SubNodesColumn>
            </BranchGroup>
            <BranchGroup>
              <MainNodeSkeleton animation="wave" variant="rounded" width={116} />
              <SubNodesColumn>
                <SubNodeSkeleton animation="wave" variant="rounded" width={84} />
              </SubNodesColumn>
            </BranchGroup>
            <BranchGroup>
              <MainNodeSkeleton animation="wave" variant="rounded" width={116} />
              <SubNodesColumn>
                <SubNodeSkeleton animation="wave" variant="rounded" width={88} />
                <SubNodeSkeleton animation="wave" variant="rounded" width={70} />
              </SubNodesColumn>
            </BranchGroup>
          </BranchSide>
        </MindmapStage>
      </CanvasSkeleton>

      {/* Bottom Pill Visualization Dock Skeleton */}
      <ZoomToolbarSkeleton>
        <DockButtonSkeleton animation="wave" variant="circular" />
        <DockButtonSkeleton animation="wave" variant="circular" />
        <DockZoomPillSkeleton animation="wave" variant="rounded" />
        <DockButtonSkeleton animation="wave" variant="circular" />
        <DockDivider />
        <DockButtonSkeleton animation="wave" variant="circular" />
        <DockButtonSkeleton animation="wave" variant="circular" />
        <DockButtonSkeleton animation="wave" variant="circular" />
        <DockDivider />
        <DockButtonSkeleton animation="wave" variant="circular" />
        <DockButtonSkeleton animation="wave" variant="circular" />
        <DockDivider />
        <DockButtonSkeleton animation="wave" variant="circular" />
      </ZoomToolbarSkeleton>
    </LoadingContainer>
  );
};

export default EditorLoadingSkeleton;
