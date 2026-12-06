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
import { $assert } from './util/assert';
import { isShrinkConnectorTouch } from './util/objectTouch';
import { isContextMenuPress } from './util/platform';
import type DragPivot from './DragPivot';
import DragTopic from './DragTopic';
import type EventBusDispatcher from './layout/EventBusDispatcher';
import type Topic from './Topic';
import type Canvas from './Canvas';

type DragEventType = 'startdragging' | 'dragging' | 'enddragging';

type DragListener = (event: MouseEvent, dragTopic: DragTopic) => void;

class DragManager {
  private _workspace: Canvas;

  private _isDragInProcess: boolean;

  private _eventDispatcher: EventBusDispatcher;

  private _listeners: Partial<Record<DragEventType, DragListener>>;

  private _mouseMoveListener: ((event: Event) => void) | undefined;

  private _mouseUpListener: ((event: Event) => void) | undefined;

  private _touchMoveListener: ((event: Event) => void) | undefined;

  private _touchEndListener: ((event: Event) => void) | undefined;

  private _touchCancelListener: ((event: Event) => void) | undefined;

  private _cancelPendingTouchHold: (() => void) | undefined;

  // Abandons the drag in progress: on window blur or Escape ...
  private _cancelListener: ((event: Event) => void) | undefined;

  private _keyDownListener: ((event: KeyboardEvent) => void) | undefined;

  private _dragPivot: DragPivot;

  private _mouseDownPosition: { x: number; y: number } | undefined;

  // Drag threshold to prevent accidental dragging on slight pointer/touch jitter
  private static DRAG_DISTANCE_THRESHOLD = 6; // Minimum screen pixels moved before mouse drag starts

  // Touch drag requires a brief stationary hold so normal single-finger swipes still pan the map.
  private static TOUCH_DRAG_HOLD_MS = 350;

  private static TOUCH_DRAG_HOLD_TOLERANCE_PX = 10;

  constructor(workspace: Canvas, eventDispatcher: EventBusDispatcher) {
    this._workspace = workspace;
    this._listeners = {};
    this._isDragInProcess = false;
    this._eventDispatcher = eventDispatcher;
    this._mouseDownPosition = undefined;
    this._cancelListener = undefined;
    this._keyDownListener = undefined;
    this._dragPivot = DragTopic.init(this._workspace);
  }

  getDragPivot(): DragPivot {
    return this._dragPivot;
  }

  add(topic: Topic) {
    // The central topic has no drag shape (createDragNode throws for it): it can not be dragged ...
    if (topic.isCentralTopic()) {
      return;
    }

    // Add behaviour ...
    const workspace = this._workspace;
    const screen = workspace.getScreenManager();
    const dragManager = this;
    const me = this;
    const mouseDownListener = function mouseDownListener(event: Event) {
      if (topic.isEmulatedMouseSuppressed?.()) {
        return;
      }
      // Only the main button drags a topic. The right click (a Ctrl press on a Mac) opens the
      // context menu, and the other buttons scroll or navigate: they may select the topic, which
      // the topic itself does, but no drag must wait for their next move. A plain Event, with no
      // button, is a press of the main button, as a MouseEvent defaults to ...
      const button = (event as MouseEvent).button ?? 0;
      if (button !== 0 || isContextMenuPress(event as MouseEvent)) {
        return;
      }
      if (workspace.isWorkspaceEventsEnabled()) {
        // Disable double drag...
        workspace.enableWorkspaceEvents(false);

        // Record mouse down screen position for drag threshold
        const pos = screen.getClientPosition(event as MouseEvent);
        me._mouseDownPosition = { x: pos.x, y: pos.y };

        // Set initial position.
        const layoutManager = me._eventDispatcher.getLayoutManager();
        const dragNode: DragTopic = DragTopic.withPivot(me._dragPivot, () =>
          topic.createDragNode(layoutManager),
        );

        // Mouse events are listened on the document, so that a release outside the container
        // still ends the drag ...
        const { document } = window;

        // Register mouse move listener ...
        const mouseMoveListener = dragManager.buildMouseMoveListener(
          workspace,
          dragNode,
          dragManager,
        );
        document.addEventListener('mousemove', mouseMoveListener);

        // Register mouse up listeners ...
        const mouseUpListener = dragManager._buildMouseUpListener(workspace, dragNode, dragManager);
        document.addEventListener('mouseup', mouseUpListener);

        me._bindAbortListeners(workspace, dragNode);

        // Change cursor.
        window.document.body.style.cursor = 'move';
      }
    };
    topic.addEvent('mousedown', mouseDownListener);

    const touchStartListener = function touchStartListener(event: Event) {
      if (isShrinkConnectorTouch(event)) {
        return;
      }
      if (topic.isEmulatedMouseSuppressed?.() || !topic.isMouseEventsEnabled?.()) {
        return;
      }
      if (!workspace.isWorkspaceEventsEnabled() || me._isDragInProcess) {
        return;
      }
      const touchEvent = event as TouchEvent;
      if (!touchEvent.touches || touchEvent.touches.length !== 1) {
        return;
      }

      me._cancelPendingTouchHold?.();

      const startTouch = touchEvent.touches[0]!;
      const touchId = startTouch.identifier;
      const startX = startTouch.clientX;
      const startY = startTouch.clientY;

      const findTouch = (list: TouchList | undefined): Touch | undefined => {
        if (!list || list.length === 0) {
          return undefined;
        }
        for (let i = 0; i < list.length; i += 1) {
          const item = list[i];
          if (item && item.identifier === touchId) {
            return item;
          }
        }
        return list[0];
      };

      const cleanupHold = () => {
        window.clearTimeout(holdTimer);
        window.removeEventListener('touchstart', onHoldTouchStart);
        window.removeEventListener('touchmove', onHoldTouchMove);
        window.removeEventListener('touchend', cleanupHold);
        window.removeEventListener('touchcancel', cleanupHold);
        window.removeEventListener('blur', cleanupHold);
        if (me._cancelPendingTouchHold === cleanupHold) {
          me._cancelPendingTouchHold = undefined;
        }
      };

      const onHoldTouchStart = (nextEvent: Event) => {
        const te = nextEvent as TouchEvent;
        if (te.touches && te.touches.length >= 2) {
          cleanupHold();
        }
      };

      const onHoldTouchMove = (moveEvent: Event) => {
        const te = moveEvent as TouchEvent;
        if (!te.touches || te.touches.length !== 1) {
          cleanupHold();
          return;
        }
        const current = findTouch(te.touches);
        if (!current) {
          cleanupHold();
          return;
        }
        if (Math.hypot(current.clientX - startX, current.clientY - startY) > DragManager.TOUCH_DRAG_HOLD_TOLERANCE_PX) {
          cleanupHold();
        }
      };

      const holdTimer = window.setTimeout(() => {
        cleanupHold();
        if (!topic.isInWorkspace() || topic.isEmulatedMouseSuppressed?.() || me._isDragInProcess) {
          return;
        }

        // Release any pending single-finger canvas pan silently before starting topic drag.
        workspace.cancelPan();
        if (!workspace.isWorkspaceEventsEnabled()) {
          return;
        }
        workspace.enableWorkspaceEvents(false);

        const designer = topic.getDesigner?.();
        if (designer && !topic.isOnFocus()) {
          designer.selectOnClick(topic, true, new MouseEvent('mousedown'));
        }
        topic.suppressEmulatedMouse?.(650);

        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          try {
            navigator.vibrate(15);
          } catch {
            // Ignore vibration permission errors.
          }
        }

        const layoutManager = me._eventDispatcher.getLayoutManager();
        const dragNode: DragTopic = DragTopic.withPivot(me._dragPivot, () =>
          topic.createDragNode(layoutManager),
        );
        dragNode.setTouchDrag(true);

        const startDragListener = me._listeners.startdragging;
        if (startDragListener) {
          startDragListener(event as unknown as MouseEvent, dragNode);
        }

        workspace.append(dragNode);
        me._isDragInProcess = true;

        const initialTouchEvent = {
          type: 'touchstart',
          touches: [{ clientX: startX, clientY: startY }],
        } as unknown as TouchEvent;
        const initialPos = screen.getWorkspaceMousePosition(initialTouchEvent);
        dragNode.setPosition(initialPos.x, initialPos.y);

        let hasTouchMoved = false;

        const touchMoveListener = (moveEvent: Event) => {
          if (dragNode.isDraggedTopicRemoved()) {
            me._endDrag(workspace, dragNode, moveEvent, true);
            return;
          }
          const te = moveEvent as TouchEvent;
          if (!te.touches || te.touches.length >= 2) {
            me._endDrag(workspace, dragNode, moveEvent, true);
            return;
          }
          const current = findTouch(te.touches);
          if (!current) {
            return;
          }
          moveEvent.preventDefault();
          if (!hasTouchMoved) {
            if (
              Math.hypot(current.clientX - startX, current.clientY - startY) <
              DragManager.DRAG_DISTANCE_THRESHOLD
            ) {
              return;
            }
            hasTouchMoved = true;
          }
          const wsPos = screen.getWorkspaceMousePosition({
            type: 'touchmove',
            touches: [{ clientX: current.clientX, clientY: current.clientY }],
          } as unknown as TouchEvent);
          dragNode.setPosition(wsPos.x, wsPos.y);
          me._listeners.dragging?.(moveEvent as unknown as MouseEvent, dragNode);
        };

        const touchEndListener = (endEvent: Event) => {
          const te = endEvent as TouchEvent;
          const ended =
            (te.touches?.length ?? 0) === 0 ||
            Boolean(te.changedTouches && findTouch(te.changedTouches));
          if (!ended) {
            return;
          }
          endEvent.preventDefault();
          endEvent.stopPropagation();
          topic.suppressEmulatedMouse?.(650);
          me._endDrag(workspace, dragNode, endEvent, !hasTouchMoved);
        };

        const touchCancelListener = (cancelEvent: Event) => {
          topic.suppressEmulatedMouse?.(650);
          me._endDrag(workspace, dragNode, cancelEvent, true);
        };

        me._touchMoveListener = touchMoveListener;
        me._touchEndListener = touchEndListener;
        me._touchCancelListener = touchCancelListener;
        window.addEventListener('touchmove', touchMoveListener, { passive: false });
        window.addEventListener('touchend', touchEndListener, { passive: false });
        window.addEventListener('touchcancel', touchCancelListener, { passive: true });
        me._bindAbortListeners(workspace, dragNode);
        window.document.body.style.cursor = 'move';
      }, DragManager.TOUCH_DRAG_HOLD_MS);

      me._cancelPendingTouchHold = cleanupHold;
      window.addEventListener('touchstart', onHoldTouchStart, { passive: true });
      window.addEventListener('touchmove', onHoldTouchMove, { passive: true });
      window.addEventListener('touchend', cleanupHold, { passive: true });
      window.addEventListener('touchcancel', cleanupHold, { passive: true });
      window.addEventListener('blur', cleanupHold);
    };
    topic.addEvent('touchstart', touchStartListener);
  }

  private _bindAbortListeners(workspace: Canvas, dragNode: DragTopic): void {
    const cancelListener = (cancelEvent: Event) =>
      this._endDrag(workspace, dragNode, cancelEvent, true);
    this._cancelListener = cancelListener;
    window.addEventListener('blur', cancelListener);
    this._keyDownListener = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key === 'Escape') {
        cancelListener(keyEvent);
      }
    };
    window.document.addEventListener('keydown', this._keyDownListener);
  }

  /**
   * Abandons the drag in progress, if any, as Escape does: the topic stays where it was and the
   * document and window listeners are released. Called when the designer is disposed.
   */
  cancel(): void {
    this._cancelPendingTouchHold?.();
    if (this._cancelListener) {
      this._cancelListener(new Event('cancel'));
    }
  }

  remove() {
    throw new Error('Not implemented: DragManager.prototype.remove');
  }

  protected buildMouseMoveListener(
    workspace: Canvas,
    dragNode: DragTopic,
    dragManager: DragManager,
  ): (event: Event) => void {
    const screen = workspace.getScreenManager();
    const result = (event: Event) => {
      // The dragged topic was removed during the drag: cancel it instead of predicting against
      // nodes the layout no longer has (throws "node could not be found").
      if (dragNode.isDraggedTopicRemoved()) {
        dragManager._endDrag(workspace, dragNode, event, true);
        return;
      }

      if (!this._isDragInProcess) {
        // Check if drag distance threshold has been met in screen pixels
        const originalEvent = event;
        const currentPos = screen.getClientPosition(originalEvent as MouseEvent);

        let distanceMoved = 0;
        if (this._mouseDownPosition) {
          const dx = currentPos.x - this._mouseDownPosition.x;
          const dy = currentPos.y - this._mouseDownPosition.y;
          distanceMoved = Math.sqrt(dx ** 2 + dy ** 2);
        }

        if (distanceMoved < DragManager.DRAG_DISTANCE_THRESHOLD) {
          // Threshold not met yet, don't start dragging
          return;
        }

        // Execute Listeners ..
        const startDragListener = dragManager._listeners.startdragging;
        if (startDragListener) {
          startDragListener(event as MouseEvent, dragNode);
        }

        // Add shadow node to the workspace.
        workspace.append(dragNode);
        this._isDragInProcess = true;
      }

      const originalEvent = event;
      const pos = screen.getWorkspaceMousePosition(originalEvent as MouseEvent);
      dragNode.setPosition(pos.x, pos.y);

      // Call mouse move listeners ...
      const dragListener = dragManager._listeners.dragging;
      if (dragListener) {
        dragListener(event as MouseEvent, dragNode);
      }

      event.preventDefault();
    };

    // allowed param reassign to avoid risks of existing code relying in this side-effect
    dragManager._mouseMoveListener = result;
    return result;
  }

  protected _buildMouseUpListener(
    workspace: Canvas,
    dragNode: DragTopic,
    dragManager: DragManager,
  ): (event: Event) => void {
    const result = (event: Event) => {
      dragManager._endDrag(workspace, dragNode, event, false);
    };
    dragManager._mouseUpListener = result;
    return result;
  }

  private _endDrag(workspace: Canvas, dragNode: DragTopic, event: Event, cancel: boolean) {
    $assert(dragNode.isDragTopic, 'dragNode must be an DragTopic');

    // Remove all the events.
    const { document } = window;
    if (this._mouseMoveListener) {
      document.removeEventListener('mousemove', this._mouseMoveListener);
    }
    if (this._mouseUpListener) {
      document.removeEventListener('mouseup', this._mouseUpListener);
    }
    if (this._touchMoveListener) {
      window.removeEventListener('touchmove', this._touchMoveListener);
    }
    if (this._touchEndListener) {
      window.removeEventListener('touchend', this._touchEndListener);
    }
    if (this._touchCancelListener) {
      window.removeEventListener('touchcancel', this._touchCancelListener);
    }
    if (this._cancelListener) {
      window.removeEventListener('blur', this._cancelListener);
    }
    if (this._keyDownListener) {
      document.removeEventListener('keydown', this._keyDownListener);
    }

    // Help GC
    this._mouseMoveListener = undefined;
    this._mouseUpListener = undefined;
    this._touchMoveListener = undefined;
    this._touchEndListener = undefined;
    this._touchCancelListener = undefined;
    this._cancelListener = undefined;
    this._keyDownListener = undefined;

    workspace.enableWorkspaceEvents(true);
    // Change the cursor to the default.
    window.document.body.style.cursor = 'default';

    if (this._isDragInProcess) {
      // A cancelled drag still ends, so that listeners can restore their state, but it does not
      // move the topic ...
      // A topic removed during the drag can not be dropped either ...
      if (cancel || dragNode.isDraggedTopicRemoved()) {
        dragNode.cancel();
      }

      // Execute Listeners only if the node has been moved.
      const endDragListener = this._listeners.enddragging;
      if (endDragListener) {
        endDragListener(event as MouseEvent, dragNode);
      }

      // Remove drag node from the workspace.
      dragNode.removeFromWorkspace(workspace);

      this._isDragInProcess = false;
    } else {
      // Even if drag didn't fully start, ensure drag pivot is hidden
      // This handles cases where mouse up happens before threshold is met
      dragNode.setVisibility(false);
    }

    // Reset drag threshold tracker
    this._mouseDownPosition = undefined;
  }

  isDragInProcess(): boolean {
    return this._isDragInProcess;
  }

  /**
   * enddragging is also fired when the drag is cancelled (window blur, Escape). The drag topic is
   * then cancelled: see DragTopic.isCancelled().
   */
  addEvent(type: DragEventType, listener: DragListener) {
    this._listeners[type] = listener;
  }
}

export default DragManager;
