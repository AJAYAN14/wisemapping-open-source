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
import { $assert } from '../util/assert';
import Node from './Node';
import SymmetricSorter from './SymmetricSorter';
import BalancedSorter from './BalancedSorter';
import type RootedTreeSet from './RootedTreeSet';
import type SizeType from '../SizeType';
import type PositionType from '../PositionType';
import type ChildrenSorterStrategy from './ChildrenSorterStrategy';
import AbstractBasicSorter from './AbstractBasicSorter';
import LayoutPass from './LayoutPass';
import type { OrientationType } from './LayoutType';

class OriginalLayout {
  private _treeSet: RootedTreeSet;

  private _singleSide: 'right' | undefined;

  constructor(treeSet: RootedTreeSet, singleSide?: 'right') {
    this._treeSet = treeSet;
    this._singleSide = singleSide;
  }

  getOrientation(): OrientationType {
    return 'horizontal';
  }

  createNode(id: number, size: SizeType, position: PositionType, type: string): Node {
    $assert(typeof id === 'number', 'id can not be null');
    const strategy: ChildrenSorterStrategy =
      type === 'root' && !this._singleSide
        ? OriginalLayout.BALANCED_SORTER
        : OriginalLayout.SYMMETRIC_SORTER;
    return new Node(id, size, position, strategy);
  }

  connectNode(parentId: number, childId: number, order: number): void {
    const parent = this._treeSet.find(parentId);
    const child = this._treeSet.find(childId);

    // Insert the new node ...
    const sorter = parent.getSorter();
    sorter.insert(this._treeSet, parent, child, order);

    // Connect the new node ...
    this._treeSet.connect(parentId, childId);

    // Fire a basic validation ...
    sorter.verify(this._treeSet, parent);
  }

  disconnectNode(nodeId: number): void {
    const node = this._treeSet.find(nodeId);
    const parent = this._treeSet.getParent(node);
    if (!parent) {
      throw new Error('Node already disconnected');
    }

    // Remove from children list.
    const sorter = parent.getSorter();
    sorter.detach(this._treeSet, node);

    // Disconnect the new node ...
    this._treeSet.disconnect(nodeId);

    // Fire a basic validation ...
    parent.getSorter().verify(this._treeSet, parent);
  }

  layout(): void {
    const roots = this._treeSet.getTreeRoots();
    roots.forEach((node) => {
      // Calculate all node heights ...
      const sorter = node.getSorter();
      const heightById = sorter.computeChildrenIdByHeights(this._treeSet, node);

      // The mind map sorters lay the branches out by these same heights: measure them only once.
      const pass = new LayoutPass(this._treeSet, node);
      pass.seedExtents(
        AbstractBasicSorter.heightExtentKey(sorter.getVerticalPadding()),
        heightById,
      );

      this.layoutChildren(node, heightById, pass);
    });
  }

  /**
   * Migrates node ordering from another layout (e.g., TreeSorter with continuous ordering)
   * to OriginalLayout's BalancedSorter (even/odd distribution) for the central topic,
   * and SymmetricSorter for non-root topics.
   */
  migrateFromLayout(centralId: number): void {
    const roots = this._treeSet.getTreeRoots();
    roots.forEach((node) => {
      this._migrateNodeOrdering(node, node.getId() === centralId);
    });
  }

  private _migrateNodeOrdering(node: Node, isRoot: boolean): void {
    const useBalanced = isRoot && !this._singleSide;
    node.setSorter(useBalanced ? OriginalLayout.BALANCED_SORTER : OriginalLayout.SYMMETRIC_SORTER);

    const children = this._treeSet.getChildren(node);
    if (children.length === 0) {
      return;
    }

    const sortedChildren = [...children].sort((a, b) => (a.getOrder() ?? 0) - (b.getOrder() ?? 0));
    sortedChildren.forEach((child, index) => {
      child.setOrder(index);
    });

    children.forEach((child) => {
      this._migrateNodeOrdering(child, false);
    });
  }

  /**
   * Places the children of `node` around it, then their own children, down the tree. Every
   * parent is laid out on every pass: where its children go depends on their sizes, orders and
   * branches, on its own size, position and side, and on the shape of the tree, which is more
   * than a change flag can tell. With the branches measured once per pass, laying a parent out
   * costs a walk of its children, and a child already in place is not moved, so a pass that
   * changes nothing moves nothing.
   */
  private layoutChildren(node: Node, heightById: Map<number, number>, pass: LayoutPass): void {
    const children = this._treeSet.getChildren(node);
    if (children.length === 0) {
      return;
    }

    const sorter = node.getSorter();
    const offsetById = sorter.computeOffsets(this._treeSet, node, pass.extentsFor(sorter));
    const parentPosition = node.getPosition();
    const hasSiblings = children.length > 1;

    children.forEach((child) => {
      const offset = offsetById.get(child.getId())!;

      const newPos = {
        x: parentPosition.x + offset.x,
        y:
          parentPosition.y +
          offset.y +
          this.calculateAlignOffset(node, child, heightById, hasSiblings),
      };
      pass.moveBranch(child, newPos);
    });

    // Continue reordering the children nodes ...
    children.forEach((child) => {
      this.layoutChildren(child, heightById, pass);
    });
  }

  /**
   * @param hasSiblings whether `node` has other children than `child`, as getSiblings(child)
   * would tell, without filtering the children of `node` for each of them.
   */
  private calculateAlignOffset(
    node: Node,
    child: Node,
    heightById: Map<number, number>,
    hasSiblings: boolean,
  ): number {
    // Center-connected topics (boxed shapes and image cards) attach lines at their vertical
    // center, so they stay centered inside their allocated branch band without vertical drift.
    if (node.getAlign() !== 'bottom' || child.getAlign() !== 'bottom') {
      return 0;
    }

    const nodeHeight = node.getSize().height;
    const childHeight = child.getSize().height;
    const childId = child.getId();
    const isSinglePath = this._treeSet.hasSinglePathToSingleLeaf(child);

    // The start of a sub-branch: a child with siblings and a single child of its own.
    const isStartOfSubBranch = hasSiblings && this._treeSet.getChildren(child).length === 1;
    if (isStartOfSubBranch && OriginalLayout._branchIsTaller(child, heightById)) {
      if (isSinglePath) {
        return (
          heightById.get(childId)! / 2 -
          (childHeight + child.getSorter().getVerticalPadding() * 2) / 2
        );
      }
      // A branching subtree occupies its full heightById band centered on child; shifting it
      // would push its descendants out of the band into an adjacent sibling branch.
      return 0;
    }

    if (hasSiblings) {
      return 0;
    }

    const desired = nodeHeight / 2 - childHeight / 2;
    if (desired === 0 || isSinglePath) {
      return desired;
    }

    // Clamp branching single-child shifts within node's allocated vertical band so descendants
    // cannot overflow into sibling branches of node's ancestors.
    const nodeBand = heightById.get(node.getId());
    const childBand = heightById.get(childId);
    if (nodeBand === undefined || childBand === undefined || node.areChildrenShrunken()) {
      return desired;
    }
    const slack = Math.max(0, (nodeBand - childBand) / 2);
    return Math.max(-slack, Math.min(slack, desired));
  }

  static _branchIsTaller(node: Node, heightById: Map<number, number>): boolean {
    return (
      heightById.get(node.getId())! >
      node.getSize().height + node.getSorter().getVerticalPadding() * 2
    );
  }

  static SYMMETRIC_SORTER: ChildrenSorterStrategy = new SymmetricSorter();

  static BALANCED_SORTER: ChildrenSorterStrategy = new BalancedSorter();
}
export default OriginalLayout;
