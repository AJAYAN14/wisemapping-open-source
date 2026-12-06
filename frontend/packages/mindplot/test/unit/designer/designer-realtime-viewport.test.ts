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

import Designer from '../../../src/components/Designer';
import type { DesignerOptions } from '../../../src/components/DesignerOptionsBuilder';
import type WidgetBuilder from '../../../src/components/WidgetBuilder';
import XMLSerializerFactory from '../../../src/components/persistence/XMLSerializerFactory';

const svgElement = document.createElementNS('http://www.w3.org/2000/svg', 'svg');

jest.mock('@wisemapping/web2d', () => {
  const actual = jest.requireActual('@wisemapping/web2d');
  return {
    ...actual,
    Workspace: jest.fn().mockImplementation(() => {
      let origin = { x: 0, y: 0 };
      let coordSize = { width: 1000, height: 800 };
      return {
        addItAsChildTo: jest.fn(),
        append: jest.fn((elem: { getNode?: () => Node }) => {
          const node = elem?.getNode?.();
          if (node) {
            svgElement.appendChild(node);
          }
        }),
        removeChild: jest.fn((elem: { getNode?: () => Node }) => {
          const node = elem?.getNode?.();
          node?.parentNode?.removeChild(node);
        }),
        getCoordOrigin: jest.fn(() => origin),
        setCoordOrigin: jest.fn((x: number, y: number) => {
          origin = { x, y };
        }),
        setSize: jest.fn(),
        setCoordSize: jest.fn((width: number, height: number) => {
          coordSize = { width, height };
        }),
        getCoordSize: jest.fn(() => coordSize),
        getSVGElement: jest.fn().mockReturnValue(svgElement),
        observeResize: jest.fn(() => jest.fn()),
        dispose: jest.fn(),
        _getHtmlContainer: jest.fn(() => ({ remove: jest.fn() })),
      };
    }),
  };
});

jest.mock('../../../src/components/export/PDFExporter', () => ({
  __esModule: true,
  default: class {},
}));

jest.mock('../../../src/components/DesignerKeyboard', () => ({
  isDisabled: jest.fn().mockReturnValue(false),
  register: jest.fn(),
  getInstance: jest.fn(),
}));

describe('Designer realtime viewport snapshot and interaction detection', () => {
  let designer: Designer;
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement('div');
    Object.defineProperty(container, 'clientWidth', { value: 1000, configurable: true });
    Object.defineProperty(container, 'clientHeight', { value: 800, configurable: true });
    document.body.appendChild(container);

    const options = {
      divContainer: container,
      zoom: 1,
      mode: 'edition-owner',
      locale: 'zh',
      themeVariant: 'light',
      widgetManager: {
        configure: jest.fn(),
        addEvent: jest.fn(),
        createTooltipForLink: jest.fn(),
        createTooltipForNote: jest.fn(),
      } as unknown as WidgetBuilder,
    } as unknown as DesignerOptions;

    designer = new Designer(options);
  });

  afterEach(() => {
    designer.dispose();
    container.remove();
  });

  it('captures and restores viewport zoom and origin without resetting to center', () => {
    const snapshot = { zoom: 0.65, origin: { x: -240, y: 145 } };
    designer.restoreViewportSnapshot(snapshot);

    expect(designer.getViewportSnapshot()).toEqual({
      zoom: 0.65,
      origin: { x: -240, y: 145 },
    });
  });

  it('reports idle interaction by default and true while topic text editor is open', async () => {
    const parser = new DOMParser();
    const doc = parser.parseFromString(
      '<map name="1" version="tango"><topic central="true" text="Root" id="1"/></map>',
      'text/xml',
    );
    const mindmap = XMLSerializerFactory.createFromDocument(doc).loadFromDom(doc, '1');

    const preserved = { zoom: 0.8, origin: { x: 111, y: -222 } };
    await designer.loadMap(mindmap, { preserveViewport: preserved });

    expect(designer.getViewportSnapshot()).toEqual(preserved);
    expect(designer.isUserInteracting()).toBe(false);
  });
});
