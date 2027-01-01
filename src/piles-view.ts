import { ItemView, Menu, setIcon, type WorkspaceLeaf } from "obsidian";

import type { BookmarkService } from "./bookmark-service.js";
import type { CardIndex } from "./card-index.js";
import type { CardService } from "./card-service.js";
import { setCardTooltip } from "./card-tooltip.js";
import type { DeskCanvasService } from "./desk-canvas-service.js";
import { addDeskCardMenuItems, type DeskCardMenuEnvironment } from "./desk-card-menu.js";
import type { DeskService } from "./desk-service.js";
import { resolvePileRowDrop } from "./desk-drop.js";
import { movePileBeside, placeCardBeside, type DeskState } from "./desk-state.js";
import { DragLabel } from "./drag-label.js";
import { promptForText } from "./modals.js";
import {
  adjacentPileRow,
  pileCardDropTarget,
  pileRowDropTarget,
  pileRows,
  type PileCardDrop,
  type PileCardRow,
  type PileRow,
  type PileRowNeighbour,
} from "./pile-list.js";
import { addPileMenuItems } from "./pile-menu.js";
import { beginThresholdPointerDrag } from "./pointer-drag.js";
import type { SlipboxAction, SlipboxSettings } from "./settings.js";

export const PILES_VIEW_TYPE = "slipbox-piles";

/** What the arrow keys move between: the piles and the cards listed below them. */
const ENTRY_SELECTOR = ".slipbox-piles-row, .slipbox-piles-card";
const ROW_DRAG_THRESHOLD_PX = 5;
const ROW_CLICK_SUPPRESSION_MS = 400;
const LIST_SCROLL_EDGE_PX = 28;
const LIST_SCROLL_STEP_PX = 6;
const LIST_SCROLL_INTERVAL_MS = 16;

export interface PilesViewHost {
  readonly settings: SlipboxSettings;
  readonly index: CardIndex;
  readonly cards: CardService;
  readonly bookmarks: BookmarkService;
  readonly deskService: DeskService;
  readonly deskCanvas: DeskCanvasService;
  /** False until the vault has been indexed, when no note can be found yet. */
  readonly hasIndexedVault: boolean;
  /** The focused pile of the Desk that was used last. */
  readonly focusedPileId: string | null;
  /** The focused card of that pile. */
  readonly focusedDeskCardPath: string | null;
  goToPile(pileId: string): Promise<void>;
  /** Open a pile at one of its cards. */
  goToCard(pileId: string, path: string): Promise<void>;
  /** Show the Desk, then run an action that needs it. */
  runDeskCardAction(
    action: SlipboxAction,
    pileId: string,
    path: string,
  ): Promise<void>;
  addNamedPile(name: string): Promise<void>;
  /** Finish an open card edit in the Desk that was used last. */
  runAfterDeskEditing(
    reason: string,
    action: () => void | Promise<void>,
  ): Promise<boolean>;
}

interface ListDrag {
  /** Called again with the same event while the list scrolls under the pointer. */
  move(event: PointerEvent): void;
  drop(): void;
  /** Remove all feedback, before a drop and after a cancelled drag. */
  clear(): void;
}

/** A list of every pile on the Desk, beside the Desk itself. */
export class PilesView extends ItemView {
  override navigation = false;
  private listEl: HTMLElement | null = null;
  private addButtonEl: HTMLElement | null = null;
  private rows: readonly PileRow[] = [];
  /** Piles whose cards are listed. This is separate from piles open on the Desk. */
  private readonly listedPileIds = new Set<string>();
  /** What the list shows, so that unrelated refreshes leave it alone. */
  private rendered = "";
  private cancelDrag: (() => void) | null = null;
  private dragging = false;
  private suppressClickUntil = 0;

  constructor(leaf: WorkspaceLeaf, private readonly plugin: PilesViewHost) {
    super(leaf);
  }

  getViewType(): string {
    return PILES_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Piles";
  }

  override getIcon(): string {
    return "layers";
  }

  override async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.contentEl.addClass("slipbox-piles-view");
    const header = this.contentEl.createDiv({ cls: "slipbox-piles-header" });
    header.createSpan({ cls: "slipbox-piles-title", text: "Piles" });
    const add = header.createEl("button", {
      cls: "slipbox-piles-add clickable-icon",
      attr: { type: "button" },
    });
    setIcon(add, "plus");
    this.addButtonEl = add;
    this.labelAddButton();
    add.addEventListener("click", () => void this.addPile());
    const list = this.contentEl.createDiv({
      cls: "slipbox-piles-list",
      attr: { role: "group" },
    });
    // Obsidian shows any aria-label as a tooltip, here over the whole list.
    setCardTooltip(list, "Piles", false);
    list.addEventListener("keydown", (event) => this.moveFocus(event));
    this.listEl = list;
    this.rendered = "";
    this.refresh();
  }

  override async onClose(): Promise<void> {
    this.cancelDrag?.();
    this.listEl = null;
    this.addButtonEl = null;
    this.rows = [];
  }

  private labelAddButton(): void {
    if (this.addButtonEl !== null) {
      setCardTooltip(
        this.addButtonEl,
        "New pile",
        this.plugin.settings.showTooltips,
        { placement: "left" },
      );
    }
  }

  /** Match the list to the Desk, unless a row is being dragged. */
  refresh(): void {
    const list = this.listEl;
    if (list === null || this.dragging || !this.plugin.hasIndexedVault) {
      return;
    }
    const { showTooltips, unfiledPileLabel } = this.plugin.settings;
    const { index, cards } = this.plugin;
    const rows = pileRows(this.plugin.deskService.snapshot, {
      unfiledLabel: unfiledPileLabel,
      address: (path) => index.filedByPath(path)?.address,
      title: (path) => {
        const file = index.fileAtPath(path);
        return file === undefined
          ? path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/u, "")
          : cards.title(file);
      },
    }, this.listedPileIds);
    const rendered = JSON.stringify([rows, showTooltips]);
    if (rendered !== this.rendered) {
      const focused = list.ownerDocument.activeElement as HTMLElement | null;
      const focusedPileId = focused !== null && list.contains(focused)
        ? focused.dataset.pileId
        : undefined;
      const { scrollTop } = list;
      this.rows = rows;
      this.rendered = rendered;
      this.labelAddButton();
      list.empty();
      if (rows.length === 0) {
        list.createDiv({
          cls: "slipbox-piles-empty",
          text: "No piles yet. Drag a Deck card onto the Desk, or add a named pile.",
        });
      }
      for (const row of rows) this.renderPile(list, row, showTooltips);
      list.scrollTop = scrollTop;
      if (focusedPileId !== undefined) {
        // Keyboard focus follows a card to another listed pile. A card that is
        // no longer listed hands it to the pile it was in.
        const cardPath = focused?.dataset.cardPath;
        const same = Array.from(list.querySelectorAll<HTMLElement>("button"))
          .find((button) => button.dataset.cardPath === cardPath &&
            (cardPath !== undefined || button.dataset.pileId === focusedPileId) &&
            button.classList[0] === focused?.classList[0]);
        (same ?? this.rowElement(focusedPileId))?.focus({ preventScroll: true });
      }
    }
    this.updateFocus();
  }

  /** Mark the focused card of the Desk, and the pile that holds it. */
  updateFocus(): void {
    const { focusedPileId, focusedDeskCardPath } = this.plugin;
    for (const element of this.entryElements) {
      const { pileId, cardPath } = element.dataset;
      const active = pileId === focusedPileId &&
        (cardPath === undefined || cardPath === focusedDeskCardPath);
      element.toggleClass("is-active", active);
      if (active) element.setAttribute("aria-current", "true");
      else element.removeAttribute("aria-current");
    }
  }

  private get entryElements(): readonly HTMLElement[] {
    return Array.from(
      this.listEl?.querySelectorAll<HTMLElement>(ENTRY_SELECTOR) ?? [],
    );
  }

  private get rowElements(): readonly HTMLElement[] {
    return Array.from(
      this.listEl?.querySelectorAll<HTMLElement>(".slipbox-piles-row") ?? [],
    );
  }

  private rowElement(pileId: string): HTMLElement | undefined {
    return this.rowElements.find((row) => row.dataset.pileId === pileId);
  }

  private renderPile(
    list: HTMLElement,
    row: PileRow,
    showTooltips: boolean,
  ): void {
    const item = list.createDiv({ cls: "slipbox-piles-item" });
    item.toggleClass("is-listed", row.cards !== undefined);
    if (row.count + row.missing > 0) {
      this.renderToggle(item, row, showTooltips);
    }
    this.renderRow(item, row, showTooltips);
    if (row.cards !== undefined && row.cards.length > 0) {
      const cards = item.createDiv({ cls: "slipbox-piles-cards" });
      for (const card of row.cards) {
        this.renderCard(cards, row, card, showTooltips);
      }
    }
  }

  private renderToggle(
    item: HTMLElement,
    row: PileRow,
    showTooltips: boolean,
  ): void {
    const listed = row.cards !== undefined;
    const toggle = item.createEl("button", {
      cls: "slipbox-piles-toggle",
      attr: {
        type: "button",
        "data-pile-id": row.id,
        "aria-expanded": String(listed),
      },
    });
    setIcon(toggle, "chevron-right");
    setCardTooltip(toggle, listed ? "Hide cards" : "Show cards", showTooltips, {
      placement: "left",
      accessibleLabel: `Cards in ${row.label}`,
    });
    toggle.addEventListener("click", () => this.listCards(row.id, !listed));
  }

  /** Show or hide a pile's cards in this list. The Desk stays as it is. */
  private listCards(pileId: string, listed: boolean): void {
    if (listed) this.listedPileIds.add(pileId);
    else this.listedPileIds.delete(pileId);
    this.refresh();
  }

  private renderCard(
    list: HTMLElement,
    row: PileRow,
    card: PileCardRow,
    showTooltips: boolean,
  ): void {
    const element = list.createEl("button", {
      cls: "slipbox-piles-card",
      attr: { type: "button", "data-pile-id": row.id, "data-card-path": card.path },
    });
    element.toggleClass("is-missing", card.missing);
    if (card.address !== undefined) {
      element.createSpan({ cls: "slipbox-piles-card-address", text: card.address });
    }
    element.createSpan({ cls: "slipbox-piles-card-title", text: card.title });
    if (card.missing) {
      element.setAttribute("aria-disabled", "true");
    }
    const label = card.missing
      ? `${card.title}. Note not found`
      : card.address === undefined ? card.title : `${card.address} · ${card.title}`;
    // The text already names the card, unless its note is missing.
    if (showTooltips || card.missing) {
      setCardTooltip(element, label, showTooltips, { placement: "left", delay: 350 });
    }
    if (!card.missing) {
      element.addEventListener("click", (event) => {
        if (event.win.performance.now() >= this.suppressClickUntil) {
          void this.plugin.goToCard(row.id, card.path);
        }
      });
      element.addEventListener("pointerdown", (event) =>
        this.beginCardDrag(event, element, card.path, label));
    }
    element.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      // A missing card has no actions of its own, but its pile can forget it.
      if (card.missing) this.showRowMenu(event, row);
      else this.showCardMenu(event, card.path);
    });
  }

  private renderRow(
    list: HTMLElement,
    row: PileRow,
    showTooltips: boolean,
  ): void {
    const element = list.createEl("button", {
      cls: "slipbox-piles-row",
      attr: { type: "button", "data-pile-id": row.id },
    });
    element.toggleClass("is-unfiled", row.unfiled);
    element.toggleClass("is-unnamed", !row.named && !row.unfiled);
    element.toggleClass("is-empty", row.count === 0);
    element.toggleClass("is-stacked", row.count > 1);
    element.toggleClass("has-missing", row.missing > 0);
    element.createSpan({
      cls: "slipbox-piles-thumbnail",
      text: String(row.count),
    });
    const text = element.createSpan({ cls: "slipbox-piles-text" });
    text.createSpan({ cls: "slipbox-piles-name", text: row.label });
    text.createSpan({ cls: "slipbox-piles-detail", text: row.detail });
    const summary = `Pile ${row.number}, ${row.count} card${row.count === 1 ? "" : "s"}`;
    setCardTooltip(element, summary, showTooltips, {
      placement: "left",
      delay: 350,
      accessibleLabel: `${row.label}. ${summary}. ${row.detail}`,
    });
    element.addEventListener("click", (event) => {
      if (event.win.performance.now() >= this.suppressClickUntil) {
        void this.plugin.goToPile(row.id);
      }
    });
    element.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      this.showRowMenu(event, row);
    });
    if (!row.unfiled) {
      element.addEventListener("pointerdown", (event) =>
        this.beginRowDrag(event, element, row.id));
    }
  }

  private async addPile(): Promise<void> {
    const name = await promptForText(this.app, "New pile", "Pile name");
    if (name !== null) {
      await this.plugin.addNamedPile(name);
    }
  }

  private showRowMenu(event: MouseEvent, row: PileRow): void {
    const pile = this.plugin.deskService.snapshot.piles.find(
      (candidate) => candidate.id === row.id,
    );
    if (pile === undefined) {
      return;
    }
    const menu = Menu.forEvent(event);
    if (!row.unfiled) {
      for (const direction of [-1, 1] as const) {
        const neighbour = adjacentPileRow(this.rows, row.id, direction);
        menu.addItem((item) => {
          item
            .setTitle(direction < 0 ? "Move up" : "Move down")
            .setIcon(direction < 0 ? "arrow-up" : "arrow-down")
            .setDisabled(neighbour === null)
            .onClick(() => this.moveRow(row.id, neighbour));
        });
      }
      menu.addSeparator();
    }
    addPileMenuItems(menu, pile, this.menuEnvironment);
    menu.showAtMouseEvent(event);
  }

  private showCardMenu(event: MouseEvent, path: string): void {
    const menu = Menu.forEvent(event);
    addDeskCardMenuItems(menu, path, this.menuEnvironment);
    menu.showAtMouseEvent(event);
  }

  private get menuEnvironment(): DeskCardMenuEnvironment {
    const { deskService } = this.plugin;
    return {
      app: this.app,
      desk: deskService,
      canvas: this.plugin.deskCanvas,
      cards: this.plugin.cards,
      index: this.plugin.index,
      bookmarks: this.plugin.bookmarks,
      runAfterEditing: (reason, action) =>
        this.plugin.runAfterDeskEditing(reason, action),
      runCardAction: (action, path, pileId) =>
        void this.runCardAction(action, path, pileId),
      moveCard: (move) => void this.plugin.runAfterDeskEditing(
        "piles-move-card",
        () => deskService.replace(move(deskService.snapshot)),
      ),
    };
  }

  /** Actions that do not show the card leave the Desk where it is. */
  private async runCardAction(
    action: SlipboxAction,
    path: string,
    pileId: string,
  ): Promise<void> {
    const { cards, deskService, index } = this.plugin;
    const file = index.fileAtPath(path);
    if (file === undefined) {
      return;
    }
    const run = (change: () => void | Promise<void>): Promise<boolean> =>
      this.plugin.runAfterDeskEditing(`piles-${action}`, change);
    switch (action) {
      case "open-note":
        await run(() => cards.open(file));
        break;
      case "copy-link": {
        const filed = index.filedByFile(file);
        if (filed !== undefined) await cards.copyLink(filed);
        break;
      }
      case "toggle-desk":
        await run(async () => {
          if (deskService.contains(path)) await deskService.toggleFile(file);
        });
        break;
      case "move-desk-card-left":
      case "move-desk-card-right":
        await run(() => deskService.moveCardBy(
          path,
          action === "move-desk-card-left" ? -1 : 1,
        ));
        break;
      case "delete-card":
        await run(async () => { await cards.delete(file); });
        break;
      default:
        await this.plugin.runDeskCardAction(action, pileId, path);
    }
  }

  private moveRow(pileId: string, neighbour: PileRowNeighbour | null): void {
    if (neighbour === null) {
      return;
    }
    const { deskService } = this.plugin;
    void this.plugin.runAfterDeskEditing("piles-reorder", () =>
      deskService.replace(movePileBeside(
        deskService.snapshot,
        pileId,
        neighbour.id,
        neighbour.side,
      )));
  }

  private beginRowDrag(
    event: PointerEvent,
    element: HTMLElement,
    pileId: string,
  ): void {
    let target: PileRowNeighbour | null = null;
    this.beginDrag(event, element, {
      move: ({ clientX, clientY }) => {
        target = this.rowTargetAt(clientX, clientY);
        this.showInsertion(target);
      },
      drop: () => this.moveRow(pileId, target),
      clear: () => this.showInsertion(null),
    });
  }

  private beginCardDrag(
    event: PointerEvent,
    element: HTMLElement,
    path: string,
    text: string,
  ): void {
    const { deskService } = this.plugin;
    const label = new DragLabel();
    let target: PileCardDrop | null = null;
    this.beginDrag(event, element, {
      move: ({ clientX, clientY }) => {
        target = this.cardTargetAt(clientX, clientY);
        // Mark nothing where the card already is.
        if (target !== null && placeCard(deskService.snapshot, path, target) === deskService.snapshot) {
          target = null;
        }
        this.showCardTarget(target);
        label.show(element.doc, text, clientX, clientY);
      },
      drop: () => {
        const dropped = target;
        if (dropped !== null) {
          void this.plugin.runAfterDeskEditing("piles-move-card", () =>
            deskService.replace(placeCard(deskService.snapshot, path, dropped)));
        }
      },
      clear: () => {
        this.showCardTarget(null);
        label.remove();
      },
    });
  }

  /** Drag something within the list. Escape cancels, and the edges scroll. */
  private beginDrag(
    event: PointerEvent,
    element: HTMLElement,
    drag: ListDrag,
  ): void {
    if (event.button !== 0) {
      return;
    }
    this.cancelDrag?.();
    const ownerWindow = element.win;
    let pointer = event;
    let scrolling: number | null = null;
    const cancelOnEscape = (key: KeyboardEvent): void => {
      if (key.key === "Escape") {
        key.preventDefault();
        key.stopPropagation();
        this.cancelDrag?.();
      }
    };
    const finish = (): void => {
      this.cancelDrag = null;
      ownerWindow.removeEventListener("keydown", cancelOnEscape, true);
      if (scrolling !== null) {
        ownerWindow.clearInterval(scrolling);
      }
      if (this.dragging) {
        this.dragging = false;
        this.suppressClickUntil = ownerWindow.performance.now() +
          ROW_CLICK_SUPPRESSION_MS;
      }
      element.removeClass("is-dragging");
      drag.clear();
    };
    this.cancelDrag = beginThresholdPointerDrag({
      captureTarget: element,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      threshold: ROW_DRAG_THRESHOLD_PX,
      onDragStart: () => {
        this.dragging = true;
        element.addClass("is-dragging");
        ownerWindow.addEventListener("keydown", cancelOnEscape, true);
        scrolling = ownerWindow.setInterval(() => {
          if (this.scrollNearEdge(pointer)) drag.move(pointer);
        }, LIST_SCROLL_INTERVAL_MS);
      },
      onDragMove: (move) => {
        pointer = move;
        drag.move(move);
      },
      onDrop: (release) => {
        // The last movement can lie elsewhere, so aim where the button came up.
        drag.move(release);
        finish();
        drag.drop();
        // Show any change that arrived during the drag.
        this.refresh();
      },
      onCancel: () => {
        finish();
        this.refresh();
      },
    });
  }

  /** Outside the list, or below its last pile, a drop does nothing. */
  private cardTargetAt(x: number, y: number): PileCardDrop | null {
    const bounds = this.listEl?.getBoundingClientRect();
    if (bounds === undefined || x < bounds.left || x > bounds.right ||
      y < bounds.top || y > bounds.bottom) {
      return null;
    }
    return pileCardDropTarget(y, this.rowElements.flatMap((row) => {
      const id = row.dataset.pileId;
      const item = row.parentElement;
      if (id === undefined || item === null) return [];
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

  private showCardTarget(target: PileCardDrop | null): void {
    for (const element of this.entryElements) {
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

  /** Outside the pane a drop does nothing, so a row can be put back. */
  private rowTargetAt(x: number, y: number): PileRowNeighbour | null {
    const bounds = this.contentEl.getBoundingClientRect();
    if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) {
      return null;
    }
    const movable = new Set(this.rows.flatMap((row) => row.unfiled ? [] : [row.id]));
    return pileRowDropTarget(y, this.rowElements.flatMap((element) => {
      const id = element.dataset.pileId;
      if (id === undefined || !movable.has(id)) return [];
      // Measure a pile with its listed cards, because it moves as a whole.
      const rect = (element.parentElement ?? element).getBoundingClientRect();
      return [{ id, middle: rect.top + rect.height / 2 }];
    }));
  }

  private showInsertion(target: PileRowNeighbour | null): void {
    for (const element of this.rowElements) {
      const side = element.dataset.pileId === target?.id ? target?.side : undefined;
      element.parentElement?.toggleClass("is-insert-before", side === "before");
      element.parentElement?.toggleClass("is-insert-after", side === "after");
    }
  }

  /** Returns whether the list moved. */
  private scrollNearEdge({ clientX, clientY }: PointerEvent): boolean {
    const list = this.listEl;
    if (list === null) {
      return false;
    }
    const bounds = list.getBoundingClientRect();
    if (clientX < bounds.left || clientX > bounds.right) {
      return false;
    }
    const before = list.scrollTop;
    if (clientY < bounds.top + LIST_SCROLL_EDGE_PX) {
      list.scrollTop -= LIST_SCROLL_STEP_PX;
    } else if (clientY > bounds.bottom - LIST_SCROLL_EDGE_PX) {
      list.scrollTop += LIST_SCROLL_STEP_PX;
    }
    return list.scrollTop !== before;
  }

  /** Up and Down move through piles and listed cards; Right and Left list and hide cards. */
  private moveFocus(event: KeyboardEvent): void {
    const entries = this.entryElements;
    const index = entries.findIndex((entry) =>
      entry === this.listEl?.ownerDocument.activeElement);
    const pileId = entries[index]?.dataset.pileId;
    if (pileId === undefined || event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }
    const onCard = entries[index]?.dataset.cardPath !== undefined;
    const listed = this.listedPileIds.has(pileId);
    switch (event.key) {
      case "ArrowDown":
        entries[index + 1]?.focus();
        break;
      case "ArrowUp":
        entries[index - 1]?.focus();
        break;
      case "Home":
        entries[0]?.focus();
        break;
      case "End":
        entries.at(-1)?.focus();
        break;
      case "ArrowRight":
        if (!onCard && !listed) this.listCards(pileId, true);
        break;
      case "ArrowLeft":
        if (onCard) this.rowElement(pileId)?.focus();
        else if (listed) this.listCards(pileId, false);
        break;
      default:
        return;
    }
    event.preventDefault();
  }
}

/** Returns the same state when the card is already there, or its target is gone. */
function placeCard(state: DeskState, path: string, { pileId, beside }: PileCardDrop): DeskState {
  return beside === undefined
    ? resolvePileRowDrop(state, path, pileId)?.state ?? state
    : placeCardBeside(state, path, pileId, beside.path, beside.side);
}
