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

/**
 * @jest-environment jsdom
 */
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { IntlProvider } from 'react-intl';
import { ThemeProvider } from '@mui/material/styles';
import type { LayoutType } from '@wisemapping/mindplot';
import LayoutSelector from '../../../src/components/action-widget/pane/layout-selector';
import NodeProperty from '../../../src/classes/model/node-property';
import { createEditorTheme } from '../../../src/theme';

const renderSelector = (initial: LayoutType) => {
  const closeModal = jest.fn();
  const setValue = jest.fn();
  const layoutModel: NodeProperty<LayoutType> = {
    getValue: () => initial,
    setValue,
  };
  const theme = createEditorTheme('light');
  render(
    <IntlProvider locale="zh" messages={{}}>
      <ThemeProvider theme={theme}>
        <LayoutSelector closeModal={closeModal} layoutModel={layoutModel} />
      </ThemeProvider>
    </IntlProvider>,
  );
  return { closeModal, setValue };
};

describe('LayoutSelector', () => {
  it('marks logic as selected and switches to mindmap or tree when clicked', () => {
    const { closeModal, setValue } = renderSelector('logic');
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(3);
    expect(radios[0]).toHaveAttribute('aria-checked', 'true');
    expect(radios[1]).toHaveAttribute('aria-checked', 'false');
    expect(radios[2]).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(radios[1]!);
    expect(setValue).toHaveBeenCalledWith('mindmap');
    expect(closeModal).toHaveBeenCalledTimes(1);
  });

  it('closes without calling setValue when selecting the already-active layout', () => {
    const { closeModal, setValue } = renderSelector('mindmap');
    const radios = screen.getAllByRole('radio');
    expect(radios[1]).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(radios[1]!);
    expect(setValue).not.toHaveBeenCalled();
    expect(closeModal).toHaveBeenCalledTimes(1);
  });
});
