import { resolvePileListDrop, type ResolvedDeckCardDrop } from "./desk-drop.js";
import type { DeskState } from "./desk-state.js";
import { DragLabel } from "./drag-label.js";
import { pileCardDropTarget, type PileCardDrop } from "./pile-list.js";

const SCROLL_EDGE_PX = 28;
const SCROLL_STEP_PX = 6;
const SCROLL_INTERVAL_MS = 16;

/** The list of the Piles sidebar beneath the pointer, if it is uncovered. */
export function pileListAtPoint(elements: readonly Element[]): HTMLElement | null {
  return elements[0]?.closest<HTMLElement>(".slipbox-piles-list") ?? null;
}

/** Where a card would land. Outside the list and below its last pile, nowhere. */
export function pileListDropAt(
  list: HTMLElement,
  x: number,
  y: number,
): PileCardDrop | null {
  const bounds = list.getBoundingClientRect();
  if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) {
    return null;
  }
  const items = Array.from(list.querySelectorAll<HTMLElement>(".slipbox-piles-item"));
  return pileCardDropTarget(y, items.flatMap((item) => {
    const row = item.querySelector<HTMLElement>(".slipbox-piles-row");
    const id = row?.dataset.pileId;
    if (row === null || id === undefined) return [];
    const { top, bottom } = item.getBoundingClientRect();
    const cards = Array.from(item.querySelectorAll<HTMLElement>(".slipbox-piles-card"));
    return [{
      id,
      top,
      bottom,
      rowBottom: row.getBoundingClientRect().bottom,
      cards: cards.flatMap((card) => {
        const path = card.dataset.cardPath;
        const rect = card.getBoundingClientRect();
        return path === undefined ? [] : [{ path, middle: rect.top + rect.height / 2 }];
      }),
    }];
  }));
}

/** Draw a line between two listed cards, or mark the row of a pile. */
export function showPileListDrop(list: HTMLElement, target: PileCardDrop | null): void {
  for (const element of Array.from(list.querySelectorAll<HTMLElement>(
    ".slipbox-piles-row, .slipbox-piles-card",
  ))) {
    const { pileId, cardPath } = element.dataset;
    const side = cardPath !== undefined && cardPath === target?.beside?.path
      ? target.beside.side
      : undefined;
    element.toggleClass("is-insert-before", side === "before");
    element.toggleClass("is-insert-after", side === "after");
    element.toggleClass(
      "is-card-drop-target",
      cardPath === undefined && target?.beside === undefined && pileId === target?.pileId,
    );
  }
}

/** Drop a card from the Deck or the Desk on the list. */
export function dropOnPileList(
  list: HTMLElement,
  x: number,
  y: number,
  state: DeskState,
  cardRef: string,
): ResolvedDeckCardDrop | null {
  const target = pileListDropAt(list, x, y);
  return target === null ? null : resolvePileListDrop(state, cardRef, target);
}

/** Scroll the list for as long as something is held near its upper or lower edge. */
export class PileListScroller {
  private held: {
    readonly list: HTMLElement;
    readonly timer: number;
  } | null = null;
  private x = 0;
  private y = 0;
  private scrolled: () => void = () => {};

  /** `scrolled` runs each time the list has moved under the pointer. */
  follow(list: HTMLElement, x: number, y: number, scrolled: () => void): void {
    this.x = x;
    this.y = y;
    this.scrolled = scrolled;
    if (this.held?.list !== list) {
      this.stop();
      this.held = {
        list,
        timer: list.win.setInterval(() => this.step(list), SCROLL_INTERVAL_MS),
      };
    }
  }

  stop(): void {
    if (this.held !== null) {
      this.held.list.win.clearInterval(this.held.timer);
      this.held = null;
    }
  }

  private step(list: HTMLElement): void {
    const bounds = list.getBoundingClientRect();
    if (this.x < bounds.left || this.x > bounds.right) {
      return;
    }
    const before = list.scrollTop;
    if (this.y < bounds.top + SCROLL_EDGE_PX) {
      list.scrollTop -= SCROLL_STEP_PX;
    } else if (this.y > bounds.bottom - SCROLL_EDGE_PX) {
      list.scrollTop += SCROLL_STEP_PX;
    }
    if (list.scrollTop !== before) {
      this.scrolled();
    }
  }
}

export interface PileListDragPoint {
  readonly x: number;
  readonly y: number;
  /** Elements under the pointer, topmost first, without the dragged card. */
  readonly elements: readonly Element[];
}

/**
 * Feedback for a card dragged from the Desk pane onto the Piles sidebar. The
 * Desk clips a card that leaves it, so a label follows the pointer for the rest
 * of the way.
 */
export class PileListDropCue {
  private readonly label = new DragLabel();
  private readonly scroller = new PileListScroller();
  private list: HTMLElement | null = null;

  update(
    workspace: HTMLElement,
    text: string,
    { x, y, elements }: PileListDragPoint,
    state: DeskState,
    cardRef: string,
  ): void {
    const list = pileListAtPoint(elements);
    if (list !== this.list) {
      this.leaveList();
      this.list = list;
    }
    if (list !== null) {
      const mark = (): void => {
        const target = pileListDropAt(list, x, y);
        // Mark nothing where the card already is.
        showPileListDrop(
          list,
          target !== null && resolvePileListDrop(state, cardRef, target) !== null
            ? target
            : null,
        );
      };
      mark();
      this.scroller.follow(list, x, y, mark);
    }

    const bounds = workspace.getBoundingClientRect();
    if (x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom) {
      this.label.remove();
    } else {
      this.label.show(workspace.doc, text, x, y);
    }
  }

  clear(): void {
    this.leaveList();
    this.label.remove();
  }

  private leaveList(): void {
    this.scroller.stop();
    if (this.list !== null) {
      showPileListDrop(this.list, null);
      this.list = null;
    }
  }
}
