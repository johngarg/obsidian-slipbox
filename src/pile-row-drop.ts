import { pileRowAtPoint, resolvePileRowDrop } from "./desk-drop.js";
import type { DeskState } from "./desk-state.js";

const LABEL_OFFSET_PX = 14;
const WINDOW_MARGIN_PX = 8;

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
  private label: HTMLElement | null = null;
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
      this.removeLabel();
      return;
    }
    this.label ??= workspace.doc.body.createDiv({
      cls: "slipbox-drag-label",
      text,
      attr: { "aria-hidden": "true" },
    });
    // The sidebar is usually at the window's edge, where the label would be cut off.
    const rightmost = workspace.win.innerWidth - this.label.offsetWidth - WINDOW_MARGIN_PX;
    this.label.setCssProps({
      left: `${Math.max(WINDOW_MARGIN_PX, Math.min(point.x + LABEL_OFFSET_PX, rightmost))}px`,
      top: `${point.y + LABEL_OFFSET_PX}px`,
    });
  }

  clear(): void {
    this.row?.removeClass("is-card-drop-target");
    this.row = null;
    this.removeLabel();
  }

  private removeLabel(): void {
    this.label?.remove();
    this.label = null;
  }
}
