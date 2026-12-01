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
import { buildDesigner } from '../commands/designer-harness';
import { stubTextMeasurement } from './RenderFixture';

jest.mock('../../../src/components/export/PDFExporter', () => ({
  __esModule: true,
  default: class MockPDFExporter {},
}));

beforeAll(() => {
  stubTextMeasurement();
});

/**
 * An empty topic shows the theme default label ("Subtopic" and friends). A topic
 * with content of its own — a raster image, an emoji, a gallery icon, a note or a
 * link — shows no label when its text is empty: the label is the hint of an empty
 * topic, not content, so it must not cover content the user added.
 */
const buildMap = () => `
<map name="empty-text" version="tango" theme="prism">
  <topic central="true" text="Root" id="0">
    <topic position="200,0" order="0" text="" id="1"/>
    <topic position="200,120" order="1" text="" id="2" image="130,90:https://example.com/roller.avif"/>
    <topic position="400,120" order="0" text="" id="3" imageEmoji="🚀"/>
    <topic position="400,200" order="1" text="" id="4" imageGallery="star"/>
  </topic>
</map>`;

describe('empty topic placeholder text', () => {
  it('shows the theme default label on a completely empty topic', async () => {
    const harness = await buildDesigner(buildMap());
    const empty = harness.topic(1);
    expect(empty.getModel().getText()).toBeUndefined();
    // No content of its own: the label is shown.
    expect(empty.hasUserContent()).toBe(false);
    expect(empty.getText()).not.toBe('');
  });

  it('shows no label on a topic whose text is empty but that has an image', async () => {
    const harness = await buildDesigner(buildMap());
    const image = harness.topic(2);
    expect(image.getModel().getText()).toBeUndefined();
    expect(image.hasUserContent()).toBe(true);
    expect(image.getText()).toBe('');
  });

  it('shows no label on a topic with an emoji or a gallery icon and no text', async () => {
    const harness = await buildDesigner(buildMap());
    expect(harness.topic(3).hasUserContent()).toBe(true);
    expect(harness.topic(3).getText()).toBe('');
    expect(harness.topic(4).hasUserContent()).toBe(true);
    expect(harness.topic(4).getText()).toBe('');
  });

  it('restores the label when the last content of a topic is removed', async () => {
    const harness = await buildDesigner(buildMap());
    const image = harness.topic(2);
    expect(image.getText()).toBe('');

    // Removing the image leaves the topic empty: the label comes back.
    image.getActionDispatcher().changeImageToTopic([2], undefined);
    expect(image.hasUserContent()).toBe(false);
    expect(image.getText()).not.toBe('');
  });
});
