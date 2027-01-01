import type { App, Menu } from "obsidian";

import type { CardService } from "./card-service.js";
import type { DeskCanvasService } from "./desk-canvas-service.js";
import type { DeskService } from "./desk-service.js";
import {
  movePileToOrdinalBoundary,
  pileHasFiledCards,
  type DeskPile,
} from "./desk-state.js";
import { promptForText } from "./modals.js";

export interface PileMenuEnvironment {
  readonly app: App;
  readonly desk: DeskService;
  readonly canvas: DeskCanvasService;
  readonly cards: Pick<CardService, "createInPile">;
  /** Finish an open card edit before changing the Desk beneath it. */
  runAfterEditing(
    reason: string,
    action: () => void | Promise<void>,
  ): Promise<boolean>;
}

/** Everything that can be done to a whole pile, on the Desk or in the sidebar. */
export function addPileMenuItems(
  menu: Menu,
  pile: DeskPile,
  environment: PileMenuEnvironment,
): void {
  addNewCardMenuItem(menu, pile, environment);
  addPileNameMenuItems(menu, pile, environment);
  addPileOrderingMenuItems(menu, pile, environment);
  menu.addSeparator();
  menu.addItem((item) => {
    item
      .setTitle("Lay out pile on active Canvas")
      .setIcon("layout-dashboard")
      .setDisabled(
        pile.cards.length === 0 || !environment.canvas.hasActiveCanvas(),
      )
      .onClick(() => environment.runAfterEditing(
        "desk-layout-active-canvas",
        () => environment.canvas.layoutPileOnActiveCanvas(pile.id),
      ));
  });
  menu.addItem((item) => {
    item
      .setTitle("Lay out pile on Canvas…")
      .setIcon("layout-template")
      .setDisabled(pile.cards.length === 0)
      .onClick(() => environment.runAfterEditing(
        "desk-layout-canvas",
        () => environment.canvas.layoutPileOnCanvas(pile.id),
      ));
  });
  menu.addItem((item) => {
    item
      .setTitle("Create Canvas from pile…")
      .setIcon("file-plus-2")
      .setDisabled(pile.cards.length === 0)
      .onClick(() => environment.runAfterEditing(
        "desk-create-canvas",
        () => environment.canvas.createCanvasFromPile(pile.id),
      ));
  });
  menu.addSeparator();
  menu.addItem((item) => {
    item
      .setTitle("Return filed cards in this pile")
      .setIcon("eraser")
      .setDisabled(!pileHasFiledCards(pile))
      .onClick(() => environment.runAfterEditing(
        "desk-return-pile",
        () => environment.desk.clearPile(pile.id),
      ));
  });
}

export function addNewCardMenuItem(
  menu: Menu,
  pile: DeskPile,
  environment: PileMenuEnvironment,
): void {
  menu.addItem((item) => {
    item
      .setTitle("New card in this pile")
      .setIcon("file-plus-2")
      .onClick(() => environment.runAfterEditing(
        "desk-new-card",
        () => environment.cards.createInPile(pile.id),
      ));
  });
}

function addPileNameMenuItems(
  menu: Menu,
  pile: DeskPile,
  environment: PileMenuEnvironment,
): void {
  const { desk } = environment;
  if (pile.id !== desk.snapshot.unfiledPileId) {
    menu.addItem((item) => {
      item
        .setTitle(pile.name === undefined ? "Name pile…" : "Rename pile…")
        .setIcon("pencil")
        .onClick(() => environment.runAfterEditing("desk-name-pile", async () => {
          const name = await promptForText(
            environment.app,
            pile.name === undefined ? "Name pile" : "Rename pile",
            "Pile name",
            pile.name ?? "",
          );
          if (name !== null) {
            await desk.namePile(pile.id, name);
          }
        }));
    });
  }
  if (pile.name !== undefined) {
    const removesPile = pile.cards.length === 0 && pile.missing === undefined;
    menu.addItem((item) => {
      item
        .setTitle(removesPile ? "Remove pile" : "Remove name")
        .setIcon(removesPile ? "trash-2" : "tag")
        .onClick(() => environment.runAfterEditing(
          "desk-remove-pile-name",
          () => desk.namePile(pile.id, null),
        ));
    });
  }
  if (pile.missing !== undefined) {
    menu.addItem((item) => {
      item
        .setTitle("Remove missing cards")
        .setIcon("file-x")
        .onClick(() => environment.runAfterEditing(
          "desk-remove-missing",
          () => desk.removeMissingCards(pile.id),
        ));
    });
  }
  menu.addSeparator();
}

export function addPileOrderingMenuItems(
  menu: Menu,
  pile: DeskPile,
  environment: PileMenuEnvironment,
): void {
  const state = environment.desk.snapshot;
  const pileIndex = state.piles.findIndex((candidate) =>
    candidate.id === pile.id
  );
  const lastPileIndex = state.piles.length - 1;
  menu.addItem((item) => {
    item
      .setTitle("Bring pile to front")
      .setIcon("bring-to-front")
      .setDisabled(pileIndex < 0 || pileIndex === lastPileIndex)
      .onClick(() => environment.runAfterEditing(
        "desk-bring-pile-to-front",
        () => environment.desk.replace(movePileToOrdinalBoundary(
          environment.desk.snapshot,
          pile.id,
          "front",
        )),
      ));
  });
  menu.addItem((item) => {
    item
      .setTitle("Send pile to back")
      .setIcon("send-to-back")
      .setDisabled(pileIndex <= 0)
      .onClick(() => environment.runAfterEditing(
        "desk-send-pile-to-back",
        () => environment.desk.replace(movePileToOrdinalBoundary(
          environment.desk.snapshot,
          pile.id,
          "back",
        )),
      ));
  });
}
