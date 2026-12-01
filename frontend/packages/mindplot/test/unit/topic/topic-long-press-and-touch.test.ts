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

import type Topic from '../../../src/components/Topic';
import { isObjectTouch } from '../../../src/components/util/objectTouch';
import type { Harness } from '../commands/designer-harness';
import { buildDesigner, SAMPLE_MAP } from '../commands/designer-harness';

jest.mock('../../../src/components/export/PDFExporter', () => ({
  __esModule: true,
  default: class MockPDFExporter {},
}));

const nativeOf = (element: unknown): SVGElement =>
  (element as { peer: { _native: SVGElement } }).peer._native;

const groupOf = (topic: Topic): SVGElement => nativeOf(topic.get2DElement());

type TouchPoint = { clientX: number; clientY: number };

const touchEvent = (type: string, touches: TouchPoint[]): Event => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'touches', { value: touches });
  Object.defineProperty(event, 'changedTouches', { value: touches });
  return event;
};

const harnesses: Harness[] = [];
const open = async (xml = SAMPLE_MAP) => {
  const harness = await buildDesigner(xml);
  harnesses.push(harness);
  harness.designer.deselectAll();
  return harness;
};

afterEach(() => {
  harnesses.splice(0).forEach((harness) => harness.designer.dispose());
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('Topic touch long-press drag & mobile ergonomics', () => {
  it('enters touch drag mode after a stationary long-press without opening inline text edit, and leaves topic unchanged when dropped in place', async () => {
    const harness = await open();
    jest.useFakeTimers();

    const topic = harness.topic(3);
    const group = groupOf(topic);
    const cancelPanSpy = jest.spyOn(harness.designer.getWorkSpace(), 'cancelPan');
    const moveConfirmListener = jest.fn();
    harness.designer.addEvent('moveConfirm', moveConfirmListener);

    group.dispatchEvent(touchEvent('touchstart', [{ clientX: 50, clientY: 60 }]));
    expect(harness.designer.getTextEditor().isActive()).toBe(false);

    jest.advanceTimersByTime(400);

    expect(cancelPanSpy).toHaveBeenCalled();
    expect(topic.isOnFocus()).toBe(true);
    expect(harness.designer.getTextEditor().isActive()).toBe(false);
    expect(topic.isMouseEventsEnabled()).toBe(false);

    // Lifting the finger without moving restores mouse events and does not fire moveConfirm.
    window.dispatchEvent(touchEvent('touchend', []));
    group.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    group.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(harness.designer.getTextEditor().isActive()).toBe(false);
    expect(topic.isMouseEventsEnabled()).toBe(true);
    expect(moveConfirmListener).not.toHaveBeenCalled();
  });

  it('cancels long-press drag when the finger moves beyond tolerance (single-finger pan)', async () => {
    const harness = await open();
    jest.useFakeTimers();

    const topic = harness.topic(3);
    const group = groupOf(topic);

    group.dispatchEvent(touchEvent('touchstart', [{ clientX: 50, clientY: 60 }]));
    window.dispatchEvent(touchEvent('touchmove', [{ clientX: 80, clientY: 60 }]));
    jest.advanceTimersByTime(500);

    expect(harness.designer.getTextEditor().isActive()).toBe(false);
    expect(topic.isMouseEventsEnabled()).toBe(true);
    window.dispatchEvent(touchEvent('touchend', []));
  });

  it('cancels long-press drag when a second finger lands (pinch gesture)', async () => {
    const harness = await open();
    jest.useFakeTimers();

    const topic = harness.topic(3);
    const group = groupOf(topic);

    group.dispatchEvent(touchEvent('touchstart', [{ clientX: 50, clientY: 60 }]));
    window.dispatchEvent(
      touchEvent('touchmove', [
        { clientX: 50, clientY: 60 },
        { clientX: 120, clientY: 120 },
      ]),
    );
    jest.advanceTimersByTime(500);

    expect(harness.designer.getTextEditor().isActive()).toBe(false);
    expect(topic.isMouseEventsEnabled()).toBe(true);
    window.dispatchEvent(touchEvent('touchend', []));
  });

  it('suppresses touch-emulated dblclick inline editing while preserving genuine mouse dblclick editing', async () => {
    const harness = await open();
    const topic = harness.topic(3);
    const group = groupOf(topic);

    // Touch interaction followed by browser-synthesized dblclick must not open the editor.
    group.dispatchEvent(touchEvent('touchstart', [{ clientX: 50, clientY: 60 }]));
    window.dispatchEvent(touchEvent('touchend', []));
    group.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    expect(harness.designer.getTextEditor().isActive()).toBe(false);

    // Genuine mouse input clears the touch window and allows dblclick editing.
    const mouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    Object.defineProperty(mouseDown, 'sourceCapabilities', { value: { firesTouchEvents: false } });
    group.dispatchEvent(mouseDown);
    group.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    expect(harness.designer.getTextEditor().getActiveTopic()).toBe(topic);
  });

  it('shows the more-actions button when a topic is selected via touch on a fine-pointer device and hides it for mouse', async () => {
    const harness = await open();
    harness.designer.addEvent('contextMenu', jest.fn());
    const topic = harness.topic(3);
    const group = groupOf(topic);

    group.dispatchEvent(touchEvent('touchstart', [{ clientX: 50, clientY: 60 }]));
    window.dispatchEvent(touchEvent('touchend', []));
    topic.setOnFocus(true);

    const shadow = harness.designer.getSelectionShadows().get(topic) as unknown as {
      _moreActionsButton?: HTMLButtonElement;
    };
    expect(shadow._moreActionsButton?.style.display).toBe('inline-flex');

    const mouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    Object.defineProperty(mouseDown, 'sourceCapabilities', { value: { firesTouchEvents: false } });
    group.dispatchEvent(mouseDown);
    topic.setOnFocus(false);
    topic.setOnFocus(true);
    expect(shadow._moreActionsButton?.style.display).toBe('none');
  });

  it('requires confirmation before committing a touch drag reparent and keeps the topic unchanged until confirmed', async () => {
    const harness = await open();
    jest.useFakeTimers();

    const child = harness.topic(2); // A1, parent is A (1)
    const targetParent = harness.topic(3); // B
    const origParent = harness.topic(1);
    const childGroup = groupOf(child);

    // Map screen coordinates straight to world coordinates in jsdom.
    jest
      .spyOn(harness.designer.getWorkSpace().getScreenManager(), 'getWorkspaceMousePosition')
      .mockImplementation((event: MouseEvent | TouchEvent | PointerEvent) => {
        const te = event as TouchEvent;
        const point = te.touches?.[0] ?? te.changedTouches?.[0] ?? (event as MouseEvent);
        return { x: point.clientX, y: point.clientY };
      });

    const moveEvents: Array<{
      topicTitle: string;
      targetParentTitle?: string;
      isReparent: boolean;
      confirm: () => void;
    }> = [];
    harness.designer.addEvent('moveConfirm', (payload) => {
      if (payload) {
        moveEvents.push(payload);
      }
    });

    const targetPos = targetParent.getPosition();
    const dropClientX = targetPos.x - targetParent.getSize().width / 2 - 20;
    const dropClientY = targetPos.y;

    // 1. Long-press + drag onto B, then cancel (do not call confirm) -> stays under A.
    childGroup.dispatchEvent(touchEvent('touchstart', [{ clientX: 350, clientY: -50 }]));
    jest.advanceTimersByTime(400);
    window.dispatchEvent(
      touchEvent('touchmove', [{ clientX: dropClientX, clientY: dropClientY }]),
    );
    window.dispatchEvent(
      touchEvent('touchend', [{ clientX: dropClientX, clientY: dropClientY }]),
    );

    expect(moveEvents).toHaveLength(1);
    expect(moveEvents[0]?.isReparent).toBe(true);
    expect(moveEvents[0]?.topicTitle).toBe('A1');
    expect(moveEvents[0]?.targetParentTitle).toBe('B');
    expect(child.getParent()).toBe(origParent);

    // 2. Confirming applies the reparent cleanly onto B.
    moveEvents[0]!.confirm();
    expect(child.getParent()).toBe(targetParent);
  });

  it('commits mouse drags directly without firing moveConfirm', async () => {
    const harness = await open();
    const child = harness.topic(2);
    const targetParent = harness.topic(3);
    const childGroup = groupOf(child);

    jest
      .spyOn(harness.designer.getWorkSpace().getScreenManager(), 'getWorkspaceMousePosition')
      .mockImplementation((event: MouseEvent | TouchEvent | PointerEvent) => {
        const me = event as MouseEvent;
        return { x: me.clientX, y: me.clientY };
      });

    const moveConfirmListener = jest.fn();
    harness.designer.addEvent('moveConfirm', moveConfirmListener);

    const targetPos = targetParent.getPosition();
    const dropX = targetPos.x - targetParent.getSize().width / 2 - 20;
    const dropY = targetPos.y;

    childGroup.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 350, clientY: -50 }),
    );
    window.document.dispatchEvent(
      new MouseEvent('mousemove', { bubbles: true, cancelable: true, clientX: dropX, clientY: dropY }),
    );
    window.document.dispatchEvent(
      new MouseEvent('mouseup', { bubbles: true, cancelable: true, clientX: dropX, clientY: dropY }),
    );

    expect(moveConfirmListener).not.toHaveBeenCalled();
    expect(child.getParent()).toBe(targetParent);
  });

  it('marks touchstart on ShrinkConnector as an object touch so tapping it does not deselect', async () => {
    const harness = await open();
    const topic = harness.topic(1);
    const shrinkConnector = topic.getShrinkConnector();
    expect(shrinkConnector).toBeDefined();

    const ellipse = (shrinkConnector as unknown as { _ellipse: { peer: { _native: SVGElement } } })
      ._ellipse.peer._native;
    const event = touchEvent('touchstart', [{ clientX: 10, clientY: 10 }]);
    ellipse.dispatchEvent(event);

    expect(isObjectTouch(event)).toBe(true);
  });

  it('hides keyboard shortcut keycaps inside action pills and expands touch padding on touch/mobile devices', async () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = jest.fn().mockImplementation((query: string) => ({
      matches: query === '(pointer: coarse)',
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }));

    try {
      const harness = await open();
      const leaf = harness.topic(3);
      leaf.setOnFocus(true);

      const shadow = harness.designer.getSelectionShadows().get(leaf) as unknown as {
        _rightPlus: HTMLDivElement & {
          _pillState: {
            badge: HTMLSpanElement;
            labelSpan: HTMLSpanElement;
            kbdSpan: HTMLSpanElement;
          };
        };
      };
      expect(shadow._rightPlus._pillState.kbdSpan.style.display).toBe('none');
      expect(shadow._rightPlus._pillState.labelSpan.textContent).toBe('子主题');
      expect(shadow._rightPlus.style.minHeight).toBe('36px');
      expect(shadow._rightPlus._pillState.badge.style.width).toBe('22px');
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it('edits the currently focused topic via designer.editSelectedTopic()', async () => {
    const harness = await open();
    expect(harness.designer.editSelectedTopic()).toBe(false);

    const topic = harness.topic(3);
    topic.setOnFocus(true);
    expect(harness.designer.editSelectedTopic()).toBe(true);
    expect(harness.designer.getTextEditor().getActiveTopic()).toBe(topic);
  });

  it('ignores sub-threshold touch pan jitter and suppresses post-pinch background clicks', async () => {
    const harness = await open();
    const topic = harness.topic(3);
    topic.setOnFocus(true);
    const canvas = harness.designer.getWorkSpace();
    const container = harness.designer.getContainer();
    const initialOrigin = canvas.getSVGElement().getAttribute('viewBox');

    // Sub-threshold touch jitter (< 10px) does not pan the canvas.
    container.dispatchEvent(touchEvent('touchstart', [{ clientX: 50, clientY: 50 }]));
    container.dispatchEvent(touchEvent('touchmove', [{ clientX: 56, clientY: 54 }]));
    container.dispatchEvent(touchEvent('touchend', []));
    expect(canvas.getSVGElement().getAttribute('viewBox')).toBe(initialOrigin);

    // Lifting one finger of a pinch keeps workspace locked until all fingers lift.
    topic.setOnFocus(true);
    container.dispatchEvent(
      touchEvent('touchstart', [
        { clientX: 20, clientY: 20 },
        { clientX: 120, clientY: 20 },
      ]),
    );
    container.dispatchEvent(touchEvent('touchend', [{ clientX: 120, clientY: 20 }]));
    expect(canvas.isWorkspaceEventsEnabled()).toBe(false);

    container.dispatchEvent(touchEvent('touchend', []));
    expect(canvas.isWorkspaceEventsEnabled()).toBe(true);

    // Emulated mousedown/mouseup immediately after pinch does not deselect the topic.
    container.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, clientX: 120, clientY: 20 }),
    );
    window.document.dispatchEvent(
      new MouseEvent('mouseup', { bubbles: true, clientX: 120, clientY: 20 }),
    );
    expect(topic.isOnFocus()).toBe(true);
  });

  it('does not start topic dragging on sub-threshold pointer jitter even after 100ms', async () => {
    const harness = await open();
    jest.useFakeTimers();

    const topic = harness.topic(3);
    const group = groupOf(topic);
    const setMouseEventsSpy = jest.spyOn(topic, 'setMouseEventsEnabled');

    group.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 100, clientY: 100 }));
    jest.advanceTimersByTime(250);
    window.document.dispatchEvent(
      new MouseEvent('mousemove', { bubbles: true, clientX: 102, clientY: 102 }),
    );

    expect(setMouseEventsSpy).not.toHaveBeenCalledWith(false);
    expect(topic.isMouseEventsEnabled()).toBe(true);
    window.document.dispatchEvent(
      new MouseEvent('mouseup', { bubbles: true, clientX: 102, clientY: 102 }),
    );
  });
});
