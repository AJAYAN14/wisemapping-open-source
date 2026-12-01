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

import LayoutManager from '../../../src/components/layout/LayoutManager';
import type Topic from '../../../src/components/Topic';
import { buildDesigner } from '../commands/designer-harness';
import { stubTextMeasurement } from '../topic/RenderFixture';

jest.mock('../../../src/components/export/PDFExporter', () => ({
  __esModule: true,
  default: class MockPDFExporter {},
}));

beforeAll(() => {
  stubTextMeasurement();
});

const boxesOverlap = (
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean => {
  const xOverlap =
    a.x - a.width / 2 < b.x + b.width / 2 && a.x + a.width / 2 > b.x - b.width / 2;
  const yOverlap =
    a.y - a.height / 2 < b.y + b.height / 2 && a.y + a.height / 2 > b.y - b.height / 2;
  return xOverlap && yOverlap;
};

const assertNoTopicOverlaps = (topics: Topic[]) => {
  const boxes = topics.map((t) => ({
    id: t.getId(),
    text: t.getText(),
    x: t.getPosition().x,
    y: t.getPosition().y,
    width: t.getSize().width,
    height: t.getSize().height,
  }));

  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i]!;
      const b = boxes[j]!;
      if (boxesOverlap(a, b)) {
        throw new Error(
          `Topics ${a.id} (${a.text}) and ${b.id} (${b.text}) overlap: ` +
            `${JSON.stringify(a)} vs ${JSON.stringify(b)}`,
        );
      }
    }
  }
};

describe('OriginalLayout with tall image cards and single-child chains', () => {
  it('keeps bottom-aligned branching subtrees within their sibling band (LayoutManager)', () => {
    const manager = new LayoutManager(0, { width: 120, height: 40 }, 'logic');
    // Sibling branch above (leaf)
    manager.addNode(1, { width: 90, height: 30 }, { x: 0, y: 0 }).connectNode(0, 1, 0);
    // Sibling branch below: single-child node -> tall image card (130px) -> two leaves
    manager.addNode(2, { width: 90, height: 30 }, { x: 0, y: 0 }).connectNode(0, 2, 1);
    manager.addNode(3, { width: 150, height: 130 }, { x: 0, y: 0 }).connectNode(2, 3, 0);
    manager.addNode(4, { width: 80, height: 30 }, { x: 0, y: 0 }).connectNode(3, 4, 0);
    manager.addNode(5, { width: 80, height: 30 }, { x: 0, y: 0 }).connectNode(3, 5, 1);
    // Sibling branch below 2 when 2 itself is tall (130px) -> 1 child -> 2 leaves
    manager.addNode(6, { width: 150, height: 130 }, { x: 0, y: 0 }).connectNode(0, 6, 2);
    manager.addNode(7, { width: 80, height: 30 }, { x: 0, y: 0 }).connectNode(6, 7, 0);
    manager.addNode(8, { width: 80, height: 30 }, { x: 0, y: 0 }).connectNode(7, 8, 0);
    manager.addNode(9, { width: 80, height: 30 }, { x: 0, y: 0 }).connectNode(7, 9, 1);

    manager.layout();

    const n1 = manager.find(1);
    const n3 = manager.find(3);
    const n6 = manager.find(6);
    const n8 = manager.find(8);

    const n1Bottom = n1.getPosition().y + n1.getSize().height / 2;
    const n3Top = n3.getPosition().y - n3.getSize().height / 2;
    const n6Bottom = n6.getPosition().y + n6.getSize().height / 2;
    const n8Top = n8.getPosition().y - n8.getSize().height / 2;

    expect(n3Top).toBeGreaterThanOrEqual(n1Bottom + 10);
    expect(n8Top).toBeGreaterThanOrEqual(n6Bottom - 100); // stays inside 6's band
    expect(
      boxesOverlap(
        { ...n1.getPosition(), ...n1.getSize() },
        { ...n3.getPosition(), ...n3.getSize() },
      ),
    ).toBe(false);
  });

  it('aligns a single child of an image card to its vertical center and prevents branch overlap', async () => {
    const xml = `
<map name="linear-guide" version="tango" theme="prism" layout="logic">
  <topic central="true" text="6.2、直线" id="0">
    <topic position="150,0" order="0" text="导向轴" id="1">
      <topic position="300,0" order="0" text="4、安装" id="2">
        <topic position="450,0" order="0" text="支撑座" id="3">
          <topic position="600,0" order="0" text="支撑座示意图" id="4" image="130,90:https://example.com/a.avif"/>
          <topic position="600,0" order="1" text="SK型" id="5"/>
        </topic>
        <topic position="450,0" order="1" text="导向轴支座" id="6"/>
      </topic>
    </topic>
    <topic position="150,0" order="1" text="直线轴承" id="7">
      <topic position="300,0" order="0" text="标准型" id="8">
        <topic position="450,0" order="0" text="标准型示意图" id="9" image="130,90:https://example.com/b.avif">
          <topic position="600,0" order="0" text="LM" id="10"/>
        </topic>
        <topic position="450,0" order="1" text="加长型" id="11">
          <topic position="600,0" order="0" text="两个标准保持器" id="12"/>
          <topic position="600,0" order="1" text="用于有扭矩场合" id="13"/>
          <topic position="600,0" order="2" text="LM-L" id="14"/>
        </topic>
        <topic position="450,0" order="2" text="缩短型" id="15">
          <topic position="600,0" order="0" text="空间狭小场合" id="16"/>
          <topic position="600,0" order="1" text="LM-T" id="17">
            <topic position="750,0" order="0" text="米思米独有" id="18"/>
          </topic>
        </topic>
        <topic position="450,0" order="3" text="大开口" id="19">
          <topic position="600,0" order="0" text="大开口示意图" id="20" image="130,90:https://example.com/c.avif"/>
          <topic position="600,0" order="1" text="换轴承不需要拆导轨" id="21"/>
        </topic>
      </topic>
      <topic position="300,0" order="1" text="法兰型" id="22"/>
    </topic>
  </topic>
</map>`;

    const { designer, topic } = await buildDesigner(xml);
    const topics = designer.getModel().getTopics();
    assertNoTopicOverlaps(topics);

    const imageCard = topic(9);
    const singleChild = topic(10);
    expect(imageCard.getSize().height).toBeGreaterThan(100);
    expect(singleChild.getPosition().y).toBe(imageCard.getPosition().y);

    const branch1Bottom = topic(6).getPosition().y + topic(6).getSize().height / 2;
    const branch2Top = imageCard.getPosition().y - imageCard.getSize().height / 2;
    expect(branch2Top).toBeGreaterThanOrEqual(branch1Bottom + 10);
  });

  it('prevents overlap when a single-child ancestor leads to an image card with multiple children', async () => {
    const xml = `
<map name="single-child-ancestor-image" version="tango" theme="prism" layout="logic">
  <topic central="true" text="Root" id="0">
    <topic position="150,0" order="0" text="Upper" id="1">
      <topic position="300,0" order="0" text="UpperLeaf" id="2"/>
    </topic>
    <topic position="150,0" order="1" text="Wrapper" id="3">
      <topic position="300,0" order="0" text="ImageHub" id="4" image="130,90:https://example.com/hub.avif">
        <topic position="450,0" order="0" text="Leaf A" id="5"/>
        <topic position="450,0" order="1" text="Leaf B" id="6"/>
      </topic>
    </topic>
  </topic>
</map>`;

    const { designer, topic } = await buildDesigner(xml);
    assertNoTopicOverlaps(designer.getModel().getTopics());
    expect(topic(4).getPosition().y).toBe(topic(3).getPosition().y);
  });

  it('updates alignment when switching a topic between line and rounded rectangle shapes', async () => {
    const xml = `
<map name="shape-align" version="tango" theme="prism" layout="logic">
  <topic central="true" text="Root" id="0">
    <topic position="150,0" order="0" text="Card" id="1" image="130,90:https://example.com/card.avif">
      <topic position="300,0" order="0" text="Child" id="2"/>
    </topic>
  </topic>
</map>`;

    const { designer, topic } = await buildDesigner(xml);
    const card = topic(1);
    const child = topic(2);
    expect(child.getPosition().y).toBe(card.getPosition().y);

    designer.getActionDispatcher().changeShapeTypeToTopic([1, 2], 'line');
    expect(child.getPosition().y).toBeGreaterThan(card.getPosition().y);

    designer.getActionDispatcher().changeShapeTypeToTopic([1, 2], 'rounded rectangle');
    expect(child.getPosition().y).toBe(card.getPosition().y);
  });
});
