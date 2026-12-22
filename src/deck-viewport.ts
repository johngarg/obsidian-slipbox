import {
  activeIndexForViewport,
  clampViewportPosition,
  deckIndexByDelta,
  stationarySelectionOffset,
} from "./deck-motion.js";
import type {
  DeckPositionMode,
  DeckPositionTarget,
  HorizontalDeckPositionMode,
} from "./deck-position.js";
import { deckRenderWindow } from "./deck-render-window.js";
import {
  pathIsAtOrBelow,
  renamePathReference,
} from "./path-reference.js";

export interface DeckViewportCard {
  readonly path: string;
}

/** Immutable ordered snapshot. */
export type DeckViewportCards = readonly DeckViewportCard[];

export interface DeckRenderWindow {
  readonly start: number;
  readonly end: number;
}

export interface DeckViewportSnapshot {
  readonly anchorPath: string | null;
  readonly anchorOffset: number;
  readonly positionModeOverride: DeckPositionMode | null;
  readonly horizontalPositionModeOverride: HorizontalDeckPositionMode | null;
  readonly renderedWindow: DeckRenderWindow | null;
}


/** Owns Deck navigation state without rendering or scheduling work. */
export class DeckViewport {
  private anchor: string | null = null;
  private offset = 0;
  private mode: DeckPositionMode | null = null;
  private horizontalMode: HorizontalDeckPositionMode | null = null;
  private renderedWindow: DeckRenderWindow | null = null;

  constructor(
    private readonly indexForPath: (path: string, cards: DeckViewportCards) => number =
      (path, cards) => cards.findIndex((card) => card.path === path),
  ) {}

  private anchorIndex(cards: DeckViewportCards): number {
    return this.anchor === null ? -1 : this.indexForPath(this.anchor, cards);
  }

  get snapshot(): DeckViewportSnapshot {
    return {
      anchorPath: this.anchor,
      anchorOffset: this.offset,
      positionModeOverride: this.mode,
      horizontalPositionModeOverride: this.horizontalMode,
      renderedWindow: this.renderedWindow,
    };
  }

  get anchorPath(): string | null {
    return this.anchor;
  }

  get positionModeOverride(): DeckPositionMode | null {
    return this.mode;
  }

  get horizontalPositionModeOverride(): HorizontalDeckPositionMode | null {
    return this.horizontalMode;
  }

  position(cards: DeckViewportCards): number {
    const anchorIndex = this.anchorIndex(cards);
    return anchorIndex < 0 ? 0 : anchorIndex + this.offset;
  }

  reconcile(cards: DeckViewportCards, resetPosition: boolean): boolean {
    const previousAnchor = this.anchor;
    const anchorIndex = this.anchorIndex(cards);
    if (anchorIndex < 0) {
      this.anchor = cards[0]?.path ?? null;
      this.offset = 0;
      if (this.anchor === null) {
        this.renderedWindow = null;
      }
      return this.anchor !== previousAnchor;
    }

    if (resetPosition) {
      this.offset = 0;
    } else {
      const position = clampViewportPosition(
        anchorIndex + this.offset,
        cards.length,
      );
      this.offset = position - anchorIndex;
    }
    return false;
  }

  navigate(path: string, cards: DeckViewportCards): boolean {
    return this.navigateToIndex(this.indexForPath(path, cards), cards);
  }

  navigateToIndex(index: number, cards: DeckViewportCards): boolean {
    const path = cards[index]?.path;
    if (path === undefined) return false;
    const changed = this.anchor !== path;
    this.anchor = path;
    this.offset = 0;
    return changed;
  }

  selectWithoutMoving(path: string, cards: DeckViewportCards): boolean {
    const targetIndex = this.indexForPath(path, cards);
    if (targetIndex < 0) {
      return false;
    }
    return this.selectIndexWithoutMoving(targetIndex, cards);
  }

  private selectIndexWithoutMoving(targetIndex: number, cards: DeckViewportCards): boolean {
    const path = cards[targetIndex]?.path;
    if (path === undefined) {
      return false;
    }
    const previousIndex = this.anchorIndex(cards);
    const changed = this.anchor !== path;
    this.offset = stationarySelectionOffset(
      previousIndex,
      targetIndex,
      this.offset,
    );
    this.anchor = path;
    return changed;
  }

  moveBy(delta: number, cards: DeckViewportCards): boolean {
    const anchorIndex = this.anchorIndex(cards);
    const targetIndex = deckIndexByDelta(
      anchorIndex,
      delta,
      cards.length,
    );
    const target = cards[targetIndex];
    return target !== undefined && target.path !== this.anchor
      ? this.selectIndexWithoutMoving(targetIndex, cards)
      : false;
  }

  panTo(position: number, cards: DeckViewportCards): boolean {
    const previousIndex = this.anchorIndex(cards);
    if (previousIndex < 0) {
      return false;
    }
    const viewportPosition = clampViewportPosition(
      position,
      cards.length,
    );
    const anchorIndex = activeIndexForViewport(
      viewportPosition,
      previousIndex,
      cards.length,
    );
    const anchor = cards[anchorIndex];
    if (anchor === undefined) {
      return false;
    }
    const changed = anchor.path !== this.anchor;
    this.anchor = anchor.path;
    this.offset = viewportPosition - anchorIndex;
    return changed;
  }

  placeAt(position: number, cards: DeckViewportCards): void {
    const anchorIndex = this.anchorIndex(cards);
    if (anchorIndex < 0) {
      this.offset = 0;
      return;
    }
    this.offset = clampViewportPosition(
      position,
      cards.length,
    ) - anchorIndex;
  }

  renamePath(oldPath: string, newPath: string): boolean {
    if (this.anchor === null) {
      return false;
    }
    const renamed = renamePathReference(this.anchor, oldPath, newPath);
    if (renamed === this.anchor) {
      return false;
    }
    this.anchor = renamed;
    return true;
  }

  deletePath(deletedPath: string): boolean {
    if (this.anchor === null || !pathIsAtOrBelow(this.anchor, deletedPath)) {
      return false;
    }
    this.anchor = null;
    this.offset = 0;
    return true;
  }

  setPositionMode(target: DeckPositionTarget): void {
    if (target === "left" || target === "right" || target === "centered") {
      this.horizontalMode = target;
    }
    if (target === "top" || target === "bottom" || target === "centered") {
      this.mode = target;
    }
  }

  recordRenderedWindow(indices: readonly number[]): DeckRenderWindow | null {
    this.renderedWindow = deckRenderWindow(indices);
    return this.renderedWindow;
  }

  reset(): void {
    this.anchor = null;
    this.offset = 0;
    this.mode = null;
    this.horizontalMode = null;
    this.renderedWindow = null;
  }
}
