import type { Menu } from "obsidian";

import type { BookmarkService } from "./bookmark-service.js";
import { addCardContextMenuItems } from "./card-context-menu.js";
import type { CardIndex } from "./card-index.js";
import type { CardService } from "./card-service.js";
import {
  cardPosition,
  moveCardBetweenPiles,
  setPilePosition,
  splitCardIntoNewPile,
  type DeskPilePosition,
  type DeskState,
} from "./desk-state.js";
import {
  addNewCardMenuItem,
  addPileOrderingMenuItems,
  type PileMenuEnvironment,
} from "./pile-menu.js";
import type { SlipboxAction } from "./settings.js";

/** How far a split-off pile lies from the pile it came from. */
const SPLIT_OFFSET_PX = 38;

export interface DeskCardMenuEnvironment extends PileMenuEnvironment {
  readonly cards: Pick<CardService, "createInPile" | "title">;
  readonly index: Pick<CardIndex, "fileAtPath" | "filedByFile">;
  readonly bookmarks: Pick<BookmarkService, "at">;
  runCardAction(action: SlipboxAction, cardRef: string, pileId: string): void;
  /** The Desk can change while a menu is open, so a move starts from its latest state. */
  moveCard(move: (state: DeskState) => DeskState, cardRef: string): void;
}

/** The actions of the card itself. Returns false when its note is unavailable. */
export function addDeskCardActionItems(
  menu: Menu,
  cardRef: string,
  pileId: string,
  environment: DeskCardMenuEnvironment,
): boolean {
  const { index, desk } = environment;
  const file = index.fileAtPath(cardRef);
  if (file === undefined) {
    return false;
  }
  const filed = index.filedByFile(file);
  const position = desk.positionOf(cardRef);
  addCardContextMenuItems({
    menu,
    title: environment.cards.title(file),
    surface: "desk",
    viewedReturnSurface: null,
    filed: filed !== undefined,
    onDesk: true,
    bookmarked: filed !== undefined &&
      environment.bookmarks.at(filed.path) !== undefined,
    canMoveLeft: position !== null && position.cardIndex > 0,
    canMoveRight: position !== null &&
      position.cardIndex < position.pileSize - 1,
    run: (action) => environment.runCardAction(action, cardRef, pileId),
  });
  return true;
}

/**
 * Everything that can be done to one card of a pile, on the Desk or in the
 * sidebar. A pile without a saved position can pass the place where it is drawn.
 */
export function addDeskCardMenuItems(
  menu: Menu,
  cardRef: string,
  environment: DeskCardMenuEnvironment,
  drawnAt?: DeskPilePosition,
): void {
  const state = environment.desk.snapshot;
  const position = cardPosition(state, cardRef);
  const pile = position === null ? undefined : state.piles[position.pileIndex];
  if (position === null || pile === undefined) {
    return;
  }
  if (addDeskCardActionItems(menu, cardRef, pile.id, environment)) {
    menu.addSeparator();
  }
  for (const offset of [-1, 1] as const) {
    menu.addItem((item) => {
      item
        .setTitle(offset < 0 ? "Move to previous pile" : "Move to next pile")
        .setIcon(offset < 0 ? "arrow-left" : "arrow-right")
        .setDisabled(state.piles[position.pileIndex + offset] === undefined)
        .onClick(() => environment.moveCard(
          (current) => moveToAdjacentPile(current, cardRef, offset),
          cardRef,
        ));
    });
  }
  menu.addItem((item) => {
    item
      .setTitle("Split into new pile")
      .setIcon("split")
      .setDisabled(pile.cards.length <= 1)
      .onClick(() => {
        const newPileId = environment.desk.createPileId();
        const origin = pile.position ?? drawnAt;
        environment.moveCard((current) => {
          const split = splitCardIntoNewPile(current, cardRef, newPileId);
          return origin === undefined ? split : setPilePosition(split, newPileId, {
            x: origin.x + SPLIT_OFFSET_PX,
            y: origin.y + SPLIT_OFFSET_PX,
          });
        }, cardRef);
      });
  });
  menu.addSeparator();
  addNewCardMenuItem(menu, pile, environment);
  addPileOrderingMenuItems(menu, pile, environment);
}

function moveToAdjacentPile(
  state: DeskState,
  cardRef: string,
  offset: -1 | 1,
): DeskState {
  const position = cardPosition(state, cardRef);
  const target = position === null
    ? undefined
    : state.piles[position.pileIndex + offset];
  return target === undefined
    ? state
    : moveCardBetweenPiles(state, cardRef, target.id);
}
