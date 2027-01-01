import { pileRowAtPoint, resolvePileRowDrop } from "./desk-drop.js";
import type { DeskState } from "./desk-state.js";
import { DragLabel } from "./drag-label.js";

export interface PileRowDragPoint {
  readonly x: number;
  readonly y: number;
  /** Elements under the pointer, topmost first, without the dragged card. */
  readonly elements: readonly Element[];
}

/**
 * Feedback for a card dragged from the Desk pane onto a row of the Piles
 * sidebar. The Desk clips a card that leaves it, so a label follows the pointer
 * for the rest of the way.
 */
export class PileRowDropCue {
  private readonly label = new DragLabel();
  private row: HTMLElement | null = null;

  update(
    workspace: HTMLElement,
    text: string,
    point: PileRowDragPoint,
    state: DeskState,
    cardRef: string,
  ): void {
    const row = pileRowAtPoint(point.elements);
    const pileId = row?.dataset.pileId;
    const target = pileId !== undefined &&
        resolvePileRowDrop(state, cardRef, pileId) !== null
      ? row
      : null;
    if (this.row !== target) {
      this.row?.removeClass("is-card-drop-target");
      target?.addClass("is-card-drop-target");
      this.row = target;
    }

    const bounds = workspace.getBoundingClientRect();
    if (
      point.x >= bounds.left && point.x <= bounds.right &&
      point.y >= bounds.top && point.y <= bounds.bottom
    ) {
      this.label.remove();
      return;
    }
    this.label.show(workspace.doc, text, point.x, point.y);
  }

  clear(): void {
    this.row?.removeClass("is-card-drop-target");
    this.row = null;
    this.label.remove();
  }
}
