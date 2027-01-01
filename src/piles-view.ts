import { ItemView, Menu, setIcon, type WorkspaceLeaf } from "obsidian";

import type { CardIndex } from "./card-index.js";
import type { CardService } from "./card-service.js";
import { setCardTooltip } from "./card-tooltip.js";
import type { DeskCanvasService } from "./desk-canvas-service.js";
import type { DeskService } from "./desk-service.js";
import { movePileBeside } from "./desk-state.js";
import { promptForText } from "./modals.js";
import {
  adjacentPileRow,
  pileRowDropTarget,
  pileRows,
  type PileRow,
  type PileRowNeighbour,
} from "./pile-list.js";
import { addPileMenuItems } from "./pile-menu.js";
import { beginThresholdPointerDrag } from "./pointer-drag.js";
import type { SlipboxSettings } from "./settings.js";

export const PILES_VIEW_TYPE = "slipbox-piles";

const ROW_DRAG_THRESHOLD_PX = 5;
const ROW_CLICK_SUPPRESSION_MS = 400;
const LIST_SCROLL_EDGE_PX = 28;
const LIST_SCROLL_STEP_PX = 12;

export interface PilesViewHost {
  readonly settings: SlipboxSettings;
  readonly index: CardIndex;
  readonly cards: CardService;
  readonly deskService: DeskService;
  readonly deskCanvas: DeskCanvasService;
  /** False until the vault has been indexed, when no note can be found yet. */
  readonly hasIndexedVault: boolean;
  /** The focused pile of the Desk that was used last. */
  readonly focusedPileId: string | null;
  goToPile(pileId: string): Promise<void>;
  addNamedPile(name: string): Promise<void>;
  /** Finish an open card edit in the Desk that was used last. */
  runAfterDeskEditing(
    reason: string,
    action: () => void | Promise<void>,
  ): Promise<boolean>;
}

/** A list of every pile on the Desk, beside the Desk itself. */
export class PilesView extends ItemView {
  override navigation = false;
  private listEl: HTMLElement | null = null;
  private addButtonEl: HTMLElement | null = null;
  private rows: readonly PileRow[] = [];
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
    list.addEventListener("keydown", (event) => this.moveRowFocus(event));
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
        return file === undefined ? path : cards.title(file);
      },
    });
    const rendered = JSON.stringify([rows, showTooltips]);
    if (rendered !== this.rendered) {
      const focused = this.focusedRowId;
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
      for (const row of rows) this.renderRow(list, row, showTooltips);
      list.scrollTop = scrollTop;
      if (focused !== null) {
        this.rowElement(focused)?.focus({ preventScroll: true });
      }
    }
    this.updateFocusedPile();
  }

  /** Mark the pile that holds the focused card. */
  updateFocusedPile(): void {
    const focused = this.plugin.focusedPileId;
    for (const element of this.rowElements) {
      const active = element.dataset.pileId === focused;
      element.toggleClass("is-active", active);
      if (active) element.setAttribute("aria-current", "true");
      else element.removeAttribute("aria-current");
    }
  }

  private get rowElements(): readonly HTMLElement[] {
    return Array.from(
      this.listEl?.querySelectorAll<HTMLElement>(".slipbox-piles-row") ?? [],
    );
  }

  private rowElement(pileId: string): HTMLElement | undefined {
    return this.rowElements.find((row) => row.dataset.pileId === pileId);
  }

  private get focusedRowId(): string | null {
    const active = this.listEl?.ownerDocument.activeElement ?? null;
    return this.rowElements.find((row) => row === active)?.dataset.pileId ?? null;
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
    addPileMenuItems(menu, pile, {
      app: this.app,
      desk: this.plugin.deskService,
      canvas: this.plugin.deskCanvas,
      cards: this.plugin.cards,
      runAfterEditing: (reason, action) =>
        this.plugin.runAfterDeskEditing(reason, action),
    });
    menu.showAtMouseEvent(event);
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
    if (event.button !== 0) {
      return;
    }
    this.cancelDrag?.();
    let target: PileRowNeighbour | null = null;
    const ownerWindow = element.win;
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
      if (this.dragging) {
        this.dragging = false;
        this.suppressClickUntil = ownerWindow.performance.now() +
          ROW_CLICK_SUPPRESSION_MS;
      }
      element.removeClass("is-dragging");
      this.showInsertion(null);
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
      },
      onDragMove: (move) => {
        this.scrollNearEdge(move.clientY);
        target = this.rowTargetAt(move.clientX, move.clientY);
        this.showInsertion(target);
      },
      onDrop: () => {
        finish();
        this.moveRow(pileId, target);
        // Show any change that arrived during the drag.
        this.refresh();
      },
      onCancel: () => {
        finish();
        this.refresh();
      },
    });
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
      const rect = element.getBoundingClientRect();
      return [{ id, middle: rect.top + rect.height / 2 }];
    }));
  }

  private showInsertion(target: PileRowNeighbour | null): void {
    for (const element of this.rowElements) {
      const side = element.dataset.pileId === target?.id ? target?.side : undefined;
      element.toggleClass("is-insert-before", side === "before");
      element.toggleClass("is-insert-after", side === "after");
    }
  }

  private scrollNearEdge(y: number): void {
    const list = this.listEl;
    if (list === null) {
      return;
    }
    const bounds = list.getBoundingClientRect();
    if (y < bounds.top + LIST_SCROLL_EDGE_PX) {
      list.scrollTop -= LIST_SCROLL_STEP_PX;
    } else if (y > bounds.bottom - LIST_SCROLL_EDGE_PX) {
      list.scrollTop += LIST_SCROLL_STEP_PX;
    }
  }

  private moveRowFocus(event: KeyboardEvent): void {
    const elements = this.rowElements;
    const index = elements.findIndex((row) => row.dataset.pileId === this.focusedRowId);
    if (index < 0 || event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }
    const next = event.key === "ArrowDown"
      ? elements[index + 1]
      : event.key === "ArrowUp"
        ? elements[index - 1]
        : event.key === "Home"
          ? elements[0]
          : event.key === "End"
            ? elements.at(-1)
            : null;
    if (next === null) {
      return;
    }
    event.preventDefault();
    next?.focus();
  }
}
