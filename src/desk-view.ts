import { findDeskCard } from "./dom.js";
import { Menu, Notice, TFile, setIcon, type App } from "obsidian";
import { CardLinkPresenter } from "./card-link-presenter.js";

import type { BookmarkService } from "./bookmark-service.js";
import { UNFILED_ADDRESS_LABEL } from "./card-address.js";
import { applyCardColor } from "./card-color.js";
import { addCardContextMenuItems } from "./card-context-menu.js";
import {
  renderCardHeaderButtons,
  type CardHeaderButtonController,
} from "./card-header-buttons.js";
import type { CardFocus } from "./card-focus.js";
import type { CardIndex } from "./card-index.js";
import type { CardService } from "./card-service.js";
import { showCardSignatureOverflowMenu } from "./card-signature-overflow.js";
import { CardSignatureManager } from "./card-signature.js";
import { cardHeaderTitle } from "./card-title.js";
import { clearCardTooltip, setCardTooltip } from "./card-tooltip.js";
import type { DeskCanvasService } from "./desk-canvas-service.js";
import { mergeTargetsChanged } from "./desk-confirmation.js";
import {
  cardDropTargetPile,
  coveredDeskDragTarget,
  pileHeaderPositionAtWorkspacePoint,
  pilePositionAtWorkspacePoint,
} from "./desk-drop.js";
import { isDeskCardFocusTarget } from "./desk-focus.js";
import { DeskPreviews } from "./desk-previews.js";
import type { DeskService } from "./desk-service.js";
import {
  cardPosition,
  cyclePileTopCard,
  deskStackJitter,
  insertionIndexForPoint,
  mergeLosesName,
  mergePiles,
  moveCardBetweenPiles,
  movePileToOrdinalBoundary,
  pileHasFiledCards,
  pileLabel,
  pileTopIndex,
  setPilePosition,
  splitCardIntoNewPile,
  type DeskCard,
  type DeskPile,
  type DeskPilePosition,
  type DeskState,
} from "./desk-state.js";
import {
  attachUnfiledAddressFiling,
  filingEditorMatchesSource,
  renderInlineFilingEditor,
  updateInlineFilingEditor,
  type InlineFilingEditorElements,
} from "./filing-editor.js";
import type { FilingSessionSnapshot } from "./filing-session.js";
import { promptForConfirmation, promptForText } from "./modals.js";
import {
  beginPointerActionAfterGate,
  beginThresholdPointerDrag,
} from "./pointer-drag.js";
import type { SlipboxAction, SlipboxSettings } from "./settings.js";
import { automaticPileWorkspacePosition } from "./workspace-layout.js";

const DRAG_THRESHOLD_PX = 5;
const DESK_SINGLE_CLICK_DELAY_MS = 320;

export interface DeskViewHost {
  readonly settings: SlipboxSettings;
  readonly index: CardIndex;
  readonly cards: CardService;
  readonly deskService: DeskService;
  readonly deskCanvas: DeskCanvasService;
  readonly bookmarks: BookmarkService;
}

export interface DeskViewActions {
  addDeckOrderingMenuItems(menu: Menu): void;
  jumpToFiledCard(path: string): Promise<void>;
  updateFilingInput(value: string): void;
  confirmFiling(): void;
  cancelFiling(): void;
  previewFilingPlacement(): void;
  filingInputFocusChanged(focused: boolean): void;
  focusViewedCard(): void;
  focusDeskCard(path: string, pileId: string): void;
  isDeskCardFocused(path: string, pileId: string): boolean;
  canRunAction(action: SlipboxAction): boolean;
  runAction(action: SlipboxAction): boolean;
  runCardAction(
    action: SlipboxAction,
    path: string,
    pileId: string,
  ): boolean;
  runAfterEditing(
    reason: string,
    action: () => void | Promise<void>,
  ): Promise<boolean>;
  previewLink(
    event: MouseEvent,
    link: HTMLElement,
    linktext: string,
    sourcePath: string,
  ): void;
}

export class DeskRenderer {
  private readonly previews: DeskPreviews;
  private focusedCard: HTMLElement | null = null;
  private rootEl: HTMLElement | null = null;
  private pilesAnchorEl: HTMLElement | null = null;
  private defaultAnchorEl: HTMLElement | null = null;
  private readonly unpositionedPiles = new Map<string, HTMLElement>();
  private workspaceEl: HTMLElement | null = null;
  private renderedState: DeskState | null = null;
  private headerObserver: IntersectionObserver | null = null;
  private readonly nearbyHeaders = new Set<string>();
  private priorityHeader: string | null = null;
  private readonly cardHeaderButtonControllers = new Map<string, CardHeaderButtonController>();
  private filingEditor: InlineFilingEditorElements | null = null;
  private suppressClickUntil = 0;
  private pendingCardClickTimer: number | null = null;
  private pendingCardClickWindow: Window | null = null;
  private readonly cardSignatures: CardSignatureManager;

  private readonly links: CardLinkPresenter;

  constructor(
    private readonly app: App,
    private readonly plugin: DeskViewHost,
    private readonly actions: DeskViewActions,
  ) {
    this.links = new CardLinkPresenter({
      app: this.app, index: this.plugin.index, cards: this.plugin.cards,
      settings: () => this.plugin.settings,
      preview: (event, target, linktext, sourcePath) => this.actions.previewLink(event, target, linktext, sourcePath),
      activate: (path) => this.actions.jumpToFiledCard(path),
      runAfterEditing: (reason, action) => this.actions.runAfterEditing(reason, action),
    });
    this.previews = new DeskPreviews(this.app, this.plugin, this.links);
    this.cardSignatures = new CardSignatureManager({
      showBranchLabels: () => this.plugin.settings.showBranchLabels,
      showTooltips: () => this.plugin.settings.showTooltips,
      previewLinksOnHover: () => this.plugin.settings.previewLinksOnHover,
      followLinksFromCards: () => this.plugin.settings.followLinksFromCards,
      branchesForPath: (path) => this.links.branchesForPath(path),
      preview: (event, target, branch, targetPath) => {
        this.actions.previewLink(event, target, branch.linktext, targetPath);
      },
      activate: (branch) => this.actions.jumpToFiledCard(branch.sourcePath),
      showOverflowMenu: showCardSignatureOverflowMenu,
      runAfterEditing: (reason, action) => {
        void this.actions.runAfterEditing(reason, action);
      },
    });
  }

  clear(): void {
    this.headerObserver?.disconnect();
    this.headerObserver = null;
    this.nearbyHeaders.clear();
    this.priorityHeader = null;
    this.renderedState = null;
    for (const controller of this.cardHeaderButtonControllers.values()) {
      controller.disconnect();
    }
    this.cardHeaderButtonControllers.clear();
    this.cardSignatures.clear();
    this.cancelPendingCardClick();
    if (this.filingEditor !== null) {
      this.actions.filingInputFocusChanged(false);
    }
    this.focusedCard = null;
    this.previews.clear();
    this.rootEl = null;
    this.pilesAnchorEl = null;
    this.defaultAnchorEl = null;
    this.unpositionedPiles.clear();
    this.workspaceEl = null;
    this.filingEditor = null;
  }

  get filingInput(): HTMLInputElement | null {
    return this.filingEditor?.input ?? null;
  }

  updateFilingState(state: FilingSessionSnapshot): void {
    if (this.filingEditor !== null) {
      updateInlineFilingEditor(this.filingEditor, state);
      this.applyFilingGuidance(this.filingEditor.input, state.guidance);
    }
  }

  private applyFilingGuidance(input: HTMLInputElement, guidance: string): void {
    input.setAttribute("aria-description", guidance);
    setCardTooltip(input, guidance, this.plugin.settings.showTooltips, {
      placement: "bottom",
      delay: 350,
      accessibleLabel: "Card address",
    });
  }

  rerenderPath(file: TFile): Promise<void> {
    return this.previews.rerender(file);
  }

  prioritizePreview(path: string): void {
    const previous = this.priorityHeader;
    if (previous && previous !== path && !this.nearbyHeaders.has(previous)) {
      this.cardHeaderButtonControllers.get(previous)?.disconnect();
    }
    this.priorityHeader = path;
    this.cardHeaderButtonControllers.get(path)?.activate();
    this.previews.prioritize(path);
  }

  updateCardFocus(focus: CardFocus | null): void {
    const card = focus?.surface === "desk" ? this.previews.cardForPath(focus.path) : undefined;
    const next = card && card.dataset.pileId === focus?.pileId ? card : null;
    if (next === this.focusedCard) return;
    this.focusedCard?.removeClass("is-card-focused");
    next?.addClass("is-card-focused");
    this.focusedCard = next;
  }

  refreshBranchMetadata(): void {
    this.cardSignatures.refreshBranches();
  }

  refreshBranchLinkOutlines(): void {
    this.previews.refreshBranchLinkOutlines();
  }

  scheduleBranchLayout(): void {
    this.cardSignatures.scheduleLayout();
  }

  render(
    stage: HTMLElement,
    space: HTMLElement,
    filing: FilingSessionSnapshot | null,
    viewedPath: string | null,
  ): void {
    const state = this.plugin.deskService.snapshot;
    this.renderedState = state;
    const cardCount = state.piles.reduce(
      (total, pile) => total + pile.cards.length,
      0,
    );
    this.attachBackgroundMenu(stage);
    this.workspaceEl = stage;
    const deskEl = space.createDiv({ cls: "slipbox-desk" });
    setCardTooltip(
      deskEl,
      `Working piles, ${cardCount} card${cardCount === 1 ? "" : "s"}`,
      this.plugin.settings.showTooltips,
      { placement: "bottom", delay: 350 },
    );
    this.rootEl = deskEl;

    this.defaultAnchorEl = deskEl.createDiv({
      cls: "slipbox-desk-default-anchor",
      attr: { "aria-hidden": "true" },
    });

    const piles = deskEl.createDiv({
      cls: "slipbox-desk-piles",
    });
    this.pilesAnchorEl = piles;
    if (state.piles.length === 0) {
      return;
    }

    const Observer = stage.ownerDocument.defaultView?.IntersectionObserver;
    if (Observer) {
      this.headerObserver = new Observer(entries => {
        for (const { target, isIntersecting } of entries) {
          const path = target.getAttribute("data-card-ref");
          const pile = target.getAttribute("data-pile-id");
          if (!path || !pile || !piles.contains(target)) continue;
          const header = this.cardHeaderButtonControllers.get(path);
          if (isIntersecting) this.nearbyHeaders.add(path);
          else this.nearbyHeaders.delete(path);
          if (isIntersecting || this.actions.isDeskCardFocused(path, pile)) header?.activate();
          else header?.disconnect();
        }
      }, { root: stage, rootMargin: "0px 400px" });
    }
    this.previews.observe(stage);
    state.piles.forEach((pile, pileIndex) => {
      this.renderPile(
        piles,
        pile,
        pileIndex,
        pile.position ?? null,
        state.expandedPileIds.includes(pile.id),
        filing,
        viewedPath,
      );
    });
    this.previews.drain();
  }

  /** Membership changes also affect the Deck, map and card actions. Let the
   * full refresh handle those, and patch only the piles already in this pane. */
  updatePiles(viewedPath: string | null, prepareRedraw: () => boolean): boolean {
    const previous = this.renderedState;
    const next = this.plugin.deskService.snapshot;
    const parent = this.pilesAnchorEl;
    if (!previous || !parent || previous.piles.length !== next.piles.length) {
      return false;
    }

    const redraw: number[] = [];
    // Tooltip labels are siblings of their pile. Avoid searching inside the cards.
    const elements = Array.from(parent.children).filter(
      (child): child is HTMLElement => child.classList.contains("slipbox-desk-pile"),
    );
    if (elements.length !== next.piles.length) return false;
    const expanded = new Set(next.expandedPileIds);
    for (const [i, pile] of next.piles.entries()) {
      const old = previous.piles[i];
      const element = elements[i];
      if (!old || old.id !== pile.id || element?.dataset.pileId !== pile.id ||
        (old.position && !pile.position)) return false;
      if (old.cards !== pile.cards) {
        const members = new Set(old.cards);
        if (members.size !== pile.cards.length || !pile.cards.every(card => members.has(card))) return false;
        redraw.push(i);
      } else if (
        old.top !== pile.top ||
        old.name !== pile.name ||
        old.missing !== pile.missing ||
        element.hasClass("is-expanded") !== expanded.has(pile.id)
      ) {
        redraw.push(i);
      }
    }

    if (redraw.length && (this.filingEditor || !prepareRedraw())) return false;
    for (const [i, pile] of next.piles.entries()) {
      if (pile.position && pile.position !== previous.piles[i]?.position) {
        this.applyPilePosition(elements[i]!, pile.position);
        this.unpositionedPiles.delete(pile.id);
      }
    }
    if (redraw.length > 0) this.cancelPendingCardClick();
    for (const i of redraw) {
      const pile = next.piles[i]!;
      const old = elements[i]!;
      const restoreFocus = old.contains(old.ownerDocument.activeElement);
      this.releasePile(old);
      const replacement = this.renderPile(parent, pile, i, pile.position ?? null,
        expanded.has(pile.id), null, viewedPath);
      old.replaceWith(replacement);
      if (restoreFocus) {
        const target = expanded.has(pile.id)
          ? replacement.querySelector<HTMLElement>(".is-card-focused") : null;
        (target ?? replacement).focus({ preventScroll: true });
      }
    }
    this.renderedState = next;
    this.previews.drain();
    return true;
  }

  private releasePile(element: HTMLElement): void {
    clearCardTooltip(element);
    this.cardSignatures.removeCard(element);
    element.querySelectorAll<HTMLElement>(".slipbox-desk-card").forEach((card) => {
      const path = card.dataset.cardRef;
      if (!path) return;
      this.headerObserver?.unobserve(card);
      this.nearbyHeaders.delete(path);
      if (this.priorityHeader === path) this.priorityHeader = null;
      this.cardHeaderButtonControllers.get(path)?.disconnect();
      this.cardHeaderButtonControllers.delete(path);
      if (this.focusedCard === card) this.focusedCard = null;
      this.previews.remove(path);
    });
  }

  /** Called after Deck geometry is settled; existing piles need no measurements. */
  positionPiles(defaultPlacementReady = true): boolean {
    if (this.unpositionedPiles.size === 0) return true;
    const applyStoredPositions = () => {
      const piles = new Map(this.plugin.deskService.snapshot.piles.map((pile) => [pile.id, pile]));
      for (const [id, element] of this.unpositionedPiles) {
        const pile = piles.get(id);
        if (pile === undefined) {
          this.unpositionedPiles.delete(id);
        } else if (pile.position !== undefined) {
          this.applyPilePosition(element, pile.position);
          this.unpositionedPiles.delete(id);
        }
      }
    };
    applyStoredPositions();
    if (this.unpositionedPiles.size === 0) return true;
    const stage = this.workspaceEl, guide = this.defaultAnchorEl, anchor = this.pilesAnchorEl;
    if (!defaultPlacementReady || stage === null || guide === null || anchor === null ||
      !stage.isConnected || stage.clientWidth <= 0 || stage.clientHeight <= 0) return false;
    const visibility = stage.win.getComputedStyle(stage).visibility;
    if (visibility === "hidden" || visibility === "collapse") return false;
    const guideBounds = guide.getBoundingClientRect(), anchorBounds = anchor.getBoundingClientRect();
    const positions = new Map<string, DeskPilePosition>();
    this.plugin.deskService.snapshot.piles.forEach((pile, index) => {
      if (!this.unpositionedPiles.has(pile.id)) return;
      const position = automaticPileWorkspacePosition(index, guideBounds, anchorBounds);
      if (position !== null) positions.set(pile.id, position);
    });
    this.plugin.deskService.initializePilePositions(positions);
    applyStoredPositions();
    return this.unpositionedPiles.size === 0;
  }

  private applyPilePosition(element: HTMLElement, position: DeskPilePosition): void {
    element.style.setProperty("--slipbox-pile-x", `${position.x}px`);
    element.style.setProperty("--slipbox-pile-y", `${position.y}px`);
    element.removeClass("is-awaiting-position");
  }

  private attachBackgroundMenu(stage: HTMLElement): void {
    stage.addEventListener("contextmenu", (event) => {
      if (event.target !== stage) {
        return;
      }
      event.preventDefault();
      const menu = Menu.forEvent(event);
      const position = this.positionAtPoint(
        event.clientX,
        event.clientY,
        this.pilesAnchorEl,
        stage,
      );
      menu.addItem((item) => {
        item
          .setTitle("New card here")
          .setIcon("file-plus-2")
          .setDisabled(position === null)
          .onClick(() => {
            if (position !== null) {
              void this.actions.runAfterEditing(
                "desk-new-card",
                () => this.plugin.cards.createAtDeskPosition(position),
              );
            }
          });
      });
      menu.addItem((item) => {
        item
          .setTitle("New card with options here")
          .setIcon("file-pen-line")
          .setDisabled(position === null)
          .onClick(() => {
            if (position !== null) {
              void this.actions.runAfterEditing(
                "desk-new-card",
                () => this.plugin.cards.createAtDeskPosition(
                  position,
                  "options",
                ),
              );
            }
          });
      });
      menu.addItem((item) => {
        item
          .setTitle("New named pile here…")
          .setIcon("layers")
          .setDisabled(position === null)
          .onClick(() => {
            if (position !== null) {
              void this.actions.runAfterEditing("desk-new-pile", async () => {
                const name = await promptForText(this.app, "New pile", "Pile name");
                if (name !== null) {
                  await this.plugin.deskService.addNamedPile(name, position);
                }
              });
            }
          });
      });
      menu.addSeparator();
      menu.addItem((item) => {
        item
          .setTitle("Collapse all piles")
          .setIcon("minimize-2")
          .setDisabled(!this.actions.canRunAction("collapse-all-piles"))
          .onClick(() => this.actions.runAction("collapse-all-piles"));
      });
      menu.addItem((item) => {
        item
          .setTitle("Return all filed cards")
          .setIcon("eraser")
          .setDisabled(!this.actions.canRunAction("return-all-filed-cards"))
          .onClick(() => this.actions.runAction("return-all-filed-cards"));
      });
      menu.addSeparator();
      this.actions.addDeckOrderingMenuItems(menu);
      menu.showAtMouseEvent(event);
    });
  }

  private renderPile(
    parent: HTMLElement,
    pile: DeskPile,
    pileIndex: number,
    position: DeskPilePosition | null,
    expanded: boolean,
    filing: FilingSessionSnapshot | null,
    viewedPath: string | null,
  ): HTMLElement {
    const empty = pile.cards.length === 0;
    const pileEl = parent.createDiv({
      cls: `slipbox-desk-pile ${expanded ? "is-expanded" : "is-collapsed"}`,
      attr: {
        "data-pile-id": pile.id,
      },
    });
    pileEl.toggleClass("is-empty", empty);
    const title = pile.name ?? (
      this.plugin.deskService.snapshot.unfiledPileId === pile.id
        ? this.plugin.settings.unfiledPileLabel
        : undefined
    );
    setCardTooltip(
      pileEl,
      `Pile ${pileIndex + 1}, ${title === undefined ? "" : `${title}, `}${pile.cards.length} card${
        pile.cards.length === 1 ? "" : "s"
      }`,
      this.plugin.settings.showTooltips,
      { placement: "bottom", delay: 350 },
    );
    pileEl.tabIndex = expanded ? -1 : 0;
    if (position === null) {
      pileEl.addClass("is-awaiting-position");
      this.unpositionedPiles.set(pile.id, pileEl);
    } else {
      this.applyPilePosition(pileEl, position);
    }

    pileEl.setAttr("role", expanded || empty ? "group" : "button");
    if (!empty) {
      pileEl.setAttr("aria-expanded", String(expanded));
    }
    this.renderPileLabel(pileEl, title, pile.missing);
    const topIndex = pileTopIndex(pile);
    const top = pile.cards[topIndex];
    pileEl.addEventListener("focusin", (event) => {
      const target = event.targetNode;
      if (target?.instanceOf(Element) === true && isDeskCardFocusTarget(target)) {
        return;
      }
      if (top !== undefined) {
        this.actions.focusDeskCard(top.cardRef, pile.id);
      }
    });
    if (!expanded) {
      this.renderStackLayers(pileEl, pile, topIndex);
      if (pile.cards.length > 1) {
        this.renderPileCycleButton(pileEl, pile, pileIndex, -1);
        this.renderPileCycleButton(pileEl, pile, pileIndex, 1);
      }
    }
    if (empty) {
      pileEl.createSpan({
        cls: "slipbox-desk-pile-placeholder",
        text: pile.missing === undefined ? "Drop cards here" : "Waiting for notes",
      });
    } else {
      const count = pileEl.createSpan({
        cls: "slipbox-desk-pile-count",
        text: String(pile.cards.length),
      });
      setCardTooltip(
        count,
        `${pile.cards.length} card${pile.cards.length === 1 ? "" : "s"}`,
        this.plugin.settings.showTooltips,
        { placement: "top", delay: 250 },
      );
    }
    let dragSurface: HTMLElement = pileEl;
    if (expanded) {
      const handle = pileEl.createEl("button", {
        cls: "slipbox-desk-pile-handle",
        attr: {
          type: "button",
        },
      });
      setIcon(handle, "grip-vertical");
      setCardTooltip(
        handle,
        `Move or collapse pile ${pileIndex + 1}. Drag to move; click to collapse.`,
        this.plugin.settings.showTooltips,
        { placement: "left", delay: 250 },
      );
      handle.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (event.win.performance.now() < this.suppressClickUntil) {
          return;
        }
        void this.actions.runAfterEditing(
          "desk-collapse-pile",
          () => this.plugin.deskService.setPileExpanded(pile.id, false),
        );
      });
      handle.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.showPileMenu(event, pile);
      });
      dragSurface = handle;
    }
    const sequence = pileEl.createDiv({
      cls: "slipbox-desk-sequence",
    });
    const render = (card: DeskCard, cardIndex: number) => {
      this.renderCard(
        sequence,
        pile,
        card,
        cardIndex,
        pileIndex,
        expanded,
        filing,
        viewedPath,
      );
    };
    if (expanded) pile.cards.forEach(render);
    else if (top !== undefined) render(top, topIndex);

    pileEl.addEventListener("click", (event) => {
      if (event.win.performance.now() < this.suppressClickUntil) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (
        event.targetNode?.instanceOf(Element) === true &&
        event.targetNode.closest("button, a, input, textarea, select") !== null
      ) {
        return;
      }
      if (
        expanded &&
        event.targetNode?.instanceOf(Element) === true &&
        event.targetNode.closest(".slipbox-desk-card") !== null
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      void this.actions.runAfterEditing(
        "desk-toggle-pile",
        () => this.plugin.deskService.setPileExpanded(pile.id, !expanded),
      );
    });
    pileEl.addEventListener("contextmenu", (event) => {
      if (
        event.targetNode?.instanceOf(Element) === true &&
        event.targetNode.closest("button, a, input, textarea, select") !== null
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (top !== undefined) {
        this.actions.focusDeskCard(top.cardRef, pile.id);
      }
      this.showPileMenu(event, pile);
    });
    this.attachPileDragging(pileEl, dragSurface, pile);
    return pileEl;
  }

  private renderPileLabel(
    parent: HTMLElement,
    title: string | undefined,
    missingCards: DeskPile["missing"],
  ): void {
    if (title === undefined && missingCards === undefined) {
      return;
    }
    const label = parent.createDiv({ cls: "slipbox-desk-pile-label" });
    if (title !== undefined) {
      label.createSpan({ cls: "slipbox-desk-pile-name", text: title });
    }
    if (missingCards !== undefined) {
      const missing = label.createSpan({
        cls: "slipbox-desk-pile-missing",
        text: missingCards.length === 1
          ? "1 note not found"
          : `${missingCards.length} notes not found`,
      });
      const paths = missingCards.slice(0, 5).map(({ card }) => card.cardRef);
      const more = missingCards.length - paths.length;
      setCardTooltip(
        missing,
        `Still syncing, or deleted: ${paths.join(", ")}${
          more > 0 ? ` and ${more} more` : ""
        }`,
        this.plugin.settings.showTooltips,
        { placement: "top", delay: 250 },
      );
    }
  }

  private renderPileCycleButton(
    parent: HTMLElement,
    pile: DeskPile,
    pileIndex: number,
    direction: -1 | 1,
  ): void {
    const previous = direction === -1;
    const label = `${previous ? "Previous" : "Next"} card in pile ${pileIndex + 1}`;
    const button = parent.createEl("button", {
      cls: `clickable-icon slipbox-desk-pile-cycle ${
        previous ? "is-previous" : "is-next"
      }`,
      attr: { type: "button" },
    });
    setIcon(button, previous ? "chevron-left" : "chevron-right");
    setCardTooltip(button, label, this.plugin.settings.showTooltips, {
      placement: previous ? "left" : "right",
      delay: 250,
    });
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      void this.actions.runAfterEditing(
        `desk-cycle-pile-${previous ? "previous" : "next"}`,
        async () => {
          await this.plugin.deskService.replace(cyclePileTopCard(
            this.plugin.deskService.snapshot,
            pile.id,
            direction,
          ));
          this.focusPileCycleButton(pile.id, direction);
        },
      );
    });
  }

  private focusPileCycleButton(pileId: string, direction: -1 | 1): void {
    if (this.rootEl === null) {
      return;
    }
    const pile = Array.from(this.rootEl.querySelectorAll<HTMLElement>(
      ".slipbox-desk-pile",
    )).find((candidate) => candidate.dataset.pileId === pileId);
    pile?.querySelector<HTMLButtonElement>(
      `.slipbox-desk-pile-cycle.${direction === -1 ? "is-previous" : "is-next"}`,
    )?.focus({ preventScroll: true });
  }

  private renderCard(
    parent: HTMLElement,
    pile: DeskPile,
    card: DeskCard,
    cardIndex: number,
    pileIndex: number,
    expanded: boolean,
    filing: FilingSessionSnapshot | null,
    viewedPath: string | null,
  ): void {
    const file = this.plugin.index.fileAtPath(card.cardRef);
    if (!(file instanceof TFile)) {
      return;
    }
    const filed = this.plugin.index.filedByFile(file);
    const address = filed?.address ?? null;
    const addressLabel = address ?? UNFILED_ADDRESS_LABEL;
    const displayTitle = this.plugin.cards.displayTitle(file);
    const title = displayTitle ?? file.basename;
    const isViewed = viewedPath === card.cardRef;
    const isFocused = !isViewed &&
      this.actions.isDeskCardFocused(card.cardRef, pile.id);
    const shell = parent.createDiv({
      cls: "slipbox-desk-card-shell",
    });
    const miniature = shell.createDiv({
      cls: "slipbox-desk-card",
      attr: {
        "data-card-ref": card.cardRef,
        role: isViewed || filed !== undefined ? "button" : "group",
      },
    });
    setCardTooltip(
      miniature,
      isViewed
        ? `${addressLabel}, ${title}; viewed card placeholder. Activate to focus the viewed card.`
        : `${addressLabel}, ${title}; card ${cardIndex + 1} of ${
            pile.cards.length
          } in pile ${pileIndex + 1}`,
      false,
    );
    miniature.dataset.pileId = pile.id;
    applyCardColor(miniature, this.plugin.cards.color(file));
    const jitter = deskStackJitter(card.cardRef, expanded ? cardIndex : 0);
    miniature.style.setProperty(
      "--slipbox-desk-card-tilt",
      `${jitter.rotationDegrees}deg`,
    );
    miniature.tabIndex = expanded ? 0 : -1;
    miniature.toggleClass("is-filed", filed !== undefined);
    miniature.toggleClass("is-unfiled", filed === undefined);
    miniature.toggleClass("is-viewed-ghost", isViewed);
    miniature.toggleClass("is-card-focused", isFocused);
    if (isFocused) this.focusedCard = miniature;
    miniature.addEventListener("focusin", () => {
      if (isViewed) {
        this.actions.focusViewedCard();
      } else {
        this.actions.focusDeskCard(card.cardRef, pile.id);
      }
    });
    const isFilingSource = filing !== null && filingEditorMatchesSource(
      filing.sourcePath,
      filing.sourceSurface,
      card.cardRef,
      "desk",
    );
    miniature.toggleClass("is-filing-source", isFilingSource);
    miniature.toggleClass(
      "is-bookmarked",
      filed !== undefined && this.plugin.bookmarks.at(filed.path) !== undefined,
    );

    const identity = miniature.createDiv({
      cls: "slipbox-desk-card-identity",
    });
    const addressEl = this.cardSignatures.render(identity, {
      path: file.path,
      address,
      addressClass: "slipbox-desk-card-address",
      interactive: expanded && !isViewed,
    });
    if (isFilingSource && filing !== null) {
      this.filingEditor = renderInlineFilingEditor(
        addressEl,
        miniature,
        filing,
        {
          showTooltips: this.plugin.settings.showTooltips,
          onInput: (value) => this.actions.updateFilingInput(value),
          onConfirm: () => this.actions.confirmFiling(),
          onCancel: () => this.actions.cancelFiling(),
          onPreview: () => this.actions.previewFilingPlacement(),
          onFocusChange: (focused) =>
            this.actions.filingInputFocusChanged(focused),
        },
      );
      this.applyFilingGuidance(this.filingEditor.input, filing.guidance);
    } else if (filed === undefined && !isViewed) {
      setCardTooltip(
        addressEl,
        "Unfiled card address; double-click to enter an address",
        this.plugin.settings.showTooltips,
        { placement: "bottom", delay: 350 },
      );
      attachUnfiledAddressFiling(addressEl, () => {
        this.actions.focusDeskCard(card.cardRef, pile.id);
        this.actions.runAction("file-card");
      });
    }
    const headerTitle = cardHeaderTitle(
      displayTitle,
      this.plugin.settings.showTitleInDeck,
    );
    if (headerTitle !== null) {
      identity.createSpan({
        cls: "slipbox-desk-card-title",
        text: headerTitle,
      });
    }
    if (!isFilingSource && !isViewed) {
      const controls = identity.createDiv({
        cls: "slipbox-desk-card-actions",
      });
      this.cardHeaderButtonControllers.set(card.cardRef, renderCardHeaderButtons({
        container: controls,
        deferLayout: expanded && !isFocused && this.headerObserver !== null,
        context: {
          surface: "desk",
          viewedReturnSurface: null,
          filed: filed !== undefined,
          onDesk: true,
          bookmarked: filed !== undefined &&
            this.plugin.bookmarks.at(filed.path) !== undefined,
          canMoveLeft: cardIndex > 0,
          canMoveRight: cardIndex < pile.cards.length - 1,
        },
        settings: this.plugin.settings.cardHeaderButtons,
        buttonClass: "slipbox-desk-card-action",
        showTooltips: this.plugin.settings.showTooltips,
        tooltipPlacement: "bottom",
        run: (action) =>
          this.actions.runCardAction(action, card.cardRef, pile.id),
      }));
      if (isFocused) this.priorityHeader = card.cardRef;
      if (expanded && this.headerObserver) this.headerObserver.observe(miniature);
      else this.nearbyHeaders.add(card.cardRef);
    }

    if (isViewed) {
      miniature.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.cancelPendingCardClick();
        this.actions.focusViewedCard();
      });
      miniature.addEventListener("keydown", (event) => {
        if (event.key !== " ") {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        this.actions.focusViewedCard();
      });
      miniature.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (expanded) {
          this.showCardMenu(event, pile, card);
        } else {
          this.showPileMenu(event, pile, card);
        }
      });
      return;
    }

    this.previews.add(miniature, file, expanded, isFocused || isFilingSource);
    miniature.addEventListener("dblclick", (event) => {
      if (
        event.targetNode?.instanceOf(Element) !== true ||
        event.targetNode.closest(".slipbox-desk-card-preview") === null ||
        event.targetNode.closest(
          "a, button, input, textarea, select, [contenteditable='true']",
        ) !== null
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      this.cancelPendingCardClick();
      this.actions.focusDeskCard(card.cardRef, pile.id);
      this.actions.runAction("edit-card");
    });

    miniature.addEventListener("click", (event) => {
      this.actions.focusDeskCard(card.cardRef, pile.id);
      if (event.win.performance.now() < this.suppressClickUntil) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (
        event.targetNode?.instanceOf(Element) === true &&
        event.targetNode.closest("button, a, input, textarea, select") !== null
      ) {
        return;
      }
      if (
        event.targetNode?.instanceOf(Element) === true &&
        event.targetNode.closest(".slipbox-desk-card-preview") !== null
      ) {
        event.preventDefault();
        event.stopPropagation();
        if (!expanded) {
          this.scheduleCardClick(() => {
            void this.actions.runAfterEditing(
              "desk-expand-pile",
              () => this.plugin.deskService.setPileExpanded(pile.id, true),
            );
          });
        }
        return;
      }
      if (!expanded) {
        event.preventDefault();
        event.stopPropagation();
        void this.actions.runAfterEditing(
          "desk-expand-pile",
          () => this.plugin.deskService.setPileExpanded(pile.id, true),
        );
      }
    });
    miniature.addEventListener("contextmenu", (event) => {
      if (
        event.targetNode?.instanceOf(Element) === true &&
        event.targetNode.closest("button, a, input, textarea, select") !== null
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      this.actions.focusDeskCard(card.cardRef, pile.id);
      if (expanded) {
        this.showCardMenu(event, pile, card);
      } else {
        this.showPileMenu(event, pile, card);
      }
    });
    this.attachCardDragging(miniature, pile, card, expanded);
  }

  private renderStackLayers(parent: HTMLElement, pile: DeskPile, top: number): void {
    for (let depth = 1; depth <= 7 && depth < pile.cards.length; depth++) {
      const card = pile.cards[(top + depth) % pile.cards.length]!;
      const jitter = deskStackJitter(card.cardRef, depth);
      const layer = parent.createDiv({
        cls: "slipbox-desk-stack-layer",
        attr: { "aria-hidden": "true" },
      });
      layer.style.setProperty("--slipbox-stack-depth", String(depth));
      layer.style.setProperty("--slipbox-stack-x", `${jitter.offsetX}px`);
      layer.style.setProperty("--slipbox-stack-y", `${jitter.offsetY}px`);
      layer.style.setProperty(
        "--slipbox-stack-tilt",
        `${jitter.rotationDegrees}deg`,
      );
    }
  }

  private showPileMenu(
    event: MouseEvent,
    pile: DeskPile,
    visibleCard?: DeskCard,
  ): void {
    const menu = Menu.forEvent(event);
    if (
      visibleCard !== undefined &&
      this.addCardFileMenuItems(menu, visibleCard, pile.id)
    ) {
      menu.addSeparator();
    }
    this.addPileNameMenuItems(menu, pile);
    this.addPileOrderingMenuItems(menu, pile);
    menu.addSeparator();
    menu.addItem((item) => {
      item
        .setTitle("Lay out pile on active Canvas")
        .setIcon("layout-dashboard")
        .setDisabled(
          pile.cards.length === 0 || !this.plugin.deskCanvas.hasActiveCanvas(),
        )
        .onClick(() => this.actions.runAfterEditing(
          "desk-layout-active-canvas",
          () => this.plugin.deskCanvas.layoutPileOnActiveCanvas(pile.id),
        ));
    });
    menu.addItem((item) => {
      item
        .setTitle("Lay out pile on Canvas…")
        .setIcon("layout-template")
        .setDisabled(pile.cards.length === 0)
        .onClick(() => this.actions.runAfterEditing(
          "desk-layout-canvas",
          () => this.plugin.deskCanvas.layoutPileOnCanvas(pile.id),
        ));
    });
    menu.addItem((item) => {
      item
        .setTitle("Create Canvas from pile…")
        .setIcon("file-plus-2")
        .setDisabled(pile.cards.length === 0)
        .onClick(() => this.actions.runAfterEditing(
          "desk-create-canvas",
          () => this.plugin.deskCanvas.createCanvasFromPile(pile.id),
        ));
    });
    menu.addSeparator();
    menu.addItem((item) => {
      item
        .setTitle("Return filed cards in this pile")
        .setIcon("eraser")
        .setDisabled(!pileHasFiledCards(pile))
        .onClick(() => this.actions.runAfterEditing(
          "desk-return-pile",
          () => this.plugin.deskService.clearPile(pile.id),
        ));
    });
    menu.showAtMouseEvent(event);
  }

  private addPileNameMenuItems(menu: Menu, pile: DeskPile): void {
    const { deskService } = this.plugin;
    if (pile.id !== deskService.snapshot.unfiledPileId) {
      menu.addItem((item) => {
        item
          .setTitle(pile.name === undefined ? "Name pile…" : "Rename pile…")
          .setIcon("pencil")
          .onClick(() => this.actions.runAfterEditing("desk-name-pile", async () => {
            const name = await promptForText(
              this.app,
              pile.name === undefined ? "Name pile" : "Rename pile",
              "Pile name",
              pile.name ?? "",
            );
            if (name !== null) {
              await deskService.namePile(pile.id, name);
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
          .onClick(() => this.actions.runAfterEditing(
            "desk-remove-pile-name",
            () => deskService.namePile(pile.id, null),
          ));
      });
    }
    if (pile.missing !== undefined) {
      menu.addItem((item) => {
        item
          .setTitle("Remove missing cards")
          .setIcon("file-x")
          .onClick(() => this.actions.runAfterEditing(
            "desk-remove-missing",
            () => deskService.removeMissingCards(pile.id),
          ));
      });
    }
    menu.addSeparator();
  }

  private showCardMenu(event: MouseEvent, pile: DeskPile, card: DeskCard): void {
    const state = this.plugin.deskService.snapshot;
    const position = cardPosition(state, card.cardRef);
    if (position === null) {
      return;
    }
    const pileEl = (event.currentTarget as HTMLElement | null)
      ?.closest<HTMLElement>(".slipbox-desk-pile") ?? null;
    const pileOrigin = state.piles[position.pileIndex]?.position ?? this.renderedPilePosition(pileEl) ?? {
      x: 0,
      y: 0,
    };
    const menu = Menu.forEvent(event);
    if (this.addCardFileMenuItems(menu, card, pile.id)) {
      menu.addSeparator();
    }
    menu.addItem((item) => {
      item
        .setTitle("Move to previous pile")
        .setIcon("arrow-left")
        .setDisabled(position.pileIndex <= 0)
        .onClick(() => this.moveToAdjacentPile(card.cardRef, -1));
    });
    menu.addItem((item) => {
      item
        .setTitle("Move to next pile")
        .setIcon("arrow-right")
        .setDisabled(position.pileIndex >= state.piles.length - 1)
        .onClick(() => this.moveToAdjacentPile(card.cardRef, 1));
    });
    menu.addItem((item) => {
      item
        .setTitle("Split into new pile")
        .setIcon("split")
        .setDisabled(pile.cards.length <= 1)
        .onClick(() => {
          const newPileId = this.plugin.deskService.createPileId();
          this.moveAndFocus(
            (current) => setPilePosition(
              splitCardIntoNewPile(current, card.cardRef, newPileId),
              newPileId,
              { x: pileOrigin.x + 38, y: pileOrigin.y + 38 },
            ),
            card.cardRef,
          );
        });
    });
    menu.addSeparator();
    this.addPileOrderingMenuItems(menu, pile);
    menu.showAtMouseEvent(event);
  }

  private addPileOrderingMenuItems(menu: Menu, pile: DeskPile): void {
    const state = this.plugin.deskService.snapshot;
    const pileIndex = state.piles.findIndex((candidate) =>
      candidate.id === pile.id
    );
    const lastPileIndex = state.piles.length - 1;
    menu.addItem((item) => {
      item
        .setTitle("Bring pile to front")
        .setIcon("bring-to-front")
        .setDisabled(pileIndex < 0 || pileIndex === lastPileIndex)
        .onClick(() => this.actions.runAfterEditing(
          "desk-bring-pile-to-front",
          () => this.plugin.deskService.replace(movePileToOrdinalBoundary(
            this.plugin.deskService.snapshot,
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
        .onClick(() => this.actions.runAfterEditing(
          "desk-send-pile-to-back",
          () => this.plugin.deskService.replace(movePileToOrdinalBoundary(
            this.plugin.deskService.snapshot,
            pile.id,
            "back",
          )),
        ));
    });
  }

  private addCardFileMenuItems(
    menu: Menu,
    card: DeskCard,
    pileId: string,
  ): boolean {
    const file = this.plugin.index.fileAtPath(card.cardRef);
    if (file === undefined) {
      return false;
    }
    const filed = this.plugin.index.filedByFile(file);
    const position = this.plugin.deskService.positionOf(card.cardRef);
    const run = (action: SlipboxAction): void => {
      this.actions.focusDeskCard(card.cardRef, pileId);
      this.actions.runAction(action);
    };
    addCardContextMenuItems({
      menu,
      title: this.plugin.cards.title(file),
      surface: "desk",
      viewedReturnSurface: null,
      filed: filed !== undefined,
      onDesk: true,
      bookmarked: filed !== undefined &&
        this.plugin.bookmarks.at(filed.path) !== undefined,
      canMoveLeft: position !== null && position.cardIndex > 0,
      canMoveRight: position !== null &&
        position.cardIndex < position.pileSize - 1,
      run,
    });
    return true;
  }

  private attachCardDragging(
    element: HTMLElement,
    pile: DeskPile,
    card: DeskCard,
    expanded: boolean,
  ): void {
    if (!expanded) {
      return;
    }
    element.addEventListener("pointerdown", (event) => {
      if (
        event.button !== 0 ||
        (
          event.targetNode?.instanceOf(Element) === true &&
          event.targetNode.closest("button, a, input, textarea, select") !== null
        )
      ) {
        return;
      }
      this.beginCardDragging(event, element, pile, card);
    });
  }

  /** Start a Desk drag that an overlaid transparent Branch View intercepted. */
  beginCoveredDeskDrag(event: PointerEvent): boolean {
    const root = this.rootEl;
    if (event.button !== 0 || root === null) {
      return false;
    }
    const target = coveredDeskDragTarget(
      root.ownerDocument.elementsFromPoint(event.clientX, event.clientY),
    );
    if (target === null) {
      return false;
    }
    const pileElement = target.kind === "pile"
      ? target.pile
      : target.card.closest<HTMLElement>(".slipbox-desk-pile");
    if (pileElement === null || !root.contains(pileElement)) {
      return false;
    }
    const pileId = pileElement.dataset.pileId;
    const pile = this.plugin.deskService.snapshot.piles.find(
      (candidate) => candidate.id === pileId,
    );
    if (pile === undefined) {
      return false;
    }
    if (target.kind === "pile") {
      this.beginPileDragging(
        event,
        target.pile,
        target.dragSurface,
        pile,
      );
      return true;
    }
    const cardRef = target.card.dataset.cardRef;
    const card = pile.cards.find((candidate) => candidate.cardRef === cardRef);
    if (card === undefined) {
      return false;
    }
    this.beginCardDragging(event, target.card, pile, card);
    return true;
  }

  private beginCardDragging(
    event: PointerEvent,
    element: HTMLElement,
    pile: DeskPile,
    card: DeskCard,
  ): void {
    const startX = event.clientX;
    const startY = event.clientY;
    const pointerId = event.pointerId;
    beginPointerActionAfterGate(
      event,
      (action) => this.actions.runAfterEditing("desk-card-drag", action),
      () => {
        beginThresholdPointerDrag({
          captureTarget: element,
          pointerId,
          startX,
          startY,
          threshold: DRAG_THRESHOLD_PX,
          onDragStart: () => {
            element.addClass("is-dragging");
            this.rootEl?.addClass("is-dragging-item");
          },
          onDragMove: (moveEvent, dx, dy) => {
            element.style.translate = `${dx}px ${dy}px`;
            this.updateCardDropCues(moveEvent, pile.id, element);
          },
          onDrop: (upEvent) => {
            this.suppressClickUntil = upEvent.win.performance.now() + 400;
            const next = this.cardDropState(
              card.cardRef,
              pile.id,
              upEvent.clientX,
              upEvent.clientY,
              element,
            );
            const nextPosition = cardPosition(next, card.cardRef);
            if (nextPosition !== null) {
              this.actions.focusDeskCard(card.cardRef, nextPosition.pileId);
            }
            this.clearDropCues();
            void this.plugin.deskService.replace(next);
          },
          onCancel: () => this.clearDropCues(),
        });
      },
    );
  }

  private attachPileDragging(
    element: HTMLElement,
    dragSurface: HTMLElement,
    pile: DeskPile,
  ): void {
    dragSurface.addEventListener("pointerdown", (event) => {
      if (
        event.button !== 0 ||
        (
          dragSurface === element &&
          event.targetNode?.instanceOf(Element) === true &&
          event.targetNode.closest("button, a, input, textarea, select") !== null
        )
      ) {
        return;
      }
      this.beginPileDragging(event, element, dragSurface, pile);
    });
  }

  private beginPileDragging(
    event: PointerEvent,
    element: HTMLElement,
    dragSurface: HTMLElement,
    pile: DeskPile,
  ): void {
    const startX = event.clientX;
    const startY = event.clientY;
    const pointerId = event.pointerId;
    beginPointerActionAfterGate(
      event,
      (action) => this.actions.runAfterEditing("desk-pile-drag", action),
      () => {
        const origin = this.renderedPilePosition(element) ??
          this.plugin.deskService.snapshot.piles.find((p) => p.id === pile.id)?.position ?? {
          x: 0,
          y: 0,
        };
        beginThresholdPointerDrag({
          captureTarget: dragSurface,
          pointerId,
          startX,
          startY,
          threshold: DRAG_THRESHOLD_PX,
          onDragStart: () => {
            element.addClass("is-dragging");
            this.rootEl?.addClass("is-dragging-item");
          },
          onDragMove: (moveEvent, dx, dy) => {
            element.style.translate = `${dx}px ${dy}px`;
            this.updatePileDropCues(moveEvent, pile.id, element);
          },
          onDrop: (upEvent) => {
            this.suppressClickUntil = upEvent.win.performance.now() + 400;
            const targetId = this.pileMergeTarget(
              pile.id,
              upEvent.clientX,
              upEvent.clientY,
              element,
            );
            if (targetId !== null && mergeLosesName(
              this.plugin.deskService.snapshot,
              pile.id,
              targetId,
            )) {
              element.setCssProps({ translate: "" });
              this.clearDropCues();
              void this.confirmMerge(pile.id, targetId);
              return;
            }
            const next = this.pileDropState(
              pile.id,
              upEvent.clientX,
              upEvent.clientY,
              element,
              {
                x: origin.x + upEvent.clientX - startX,
                y: origin.y + upEvent.clientY - startY,
              },
            );
            this.clearDropCues();
            void this.plugin.deskService.replace(next);
          },
          onCancel: () => {
            element.setCssProps({ translate: "" });
            this.clearDropCues();
          },
        });
      },
    );
  }

  private cardDropState(
    cardRef: string,
    sourcePileId: string,
    x: number,
    y: number,
    dragged: HTMLElement,
  ) {
    const state = this.plugin.deskService.snapshot;
    const targetPileEl = cardDropTargetPile(
      this.elementsBelowPoint(x, y, dragged),
      sourcePileId,
    );
    const targetPileId = targetPileEl?.dataset.pileId;
    if (targetPileEl !== null && targetPileId !== undefined) {
      const cards = Array.from(targetPileEl.querySelectorAll<HTMLElement>(
        ".slipbox-desk-card:not(.is-dragging)",
      ));
      const insertionIndex = insertionIndexForPoint(
        x,
        cards.map((element) => {
          const rect = element.getBoundingClientRect();
          return rect.left + rect.width / 2;
        }),
      );
      return moveCardBetweenPiles(state, cardRef, targetPileId, insertionIndex);
    }
    const newPosition = this.positionAtPoint(x, y);
    if (newPosition !== null) {
      const newPileId = this.plugin.deskService.createPileId();
      const split = splitCardIntoNewPile(state, cardRef, newPileId);
      return setPilePosition(split, newPileId, newPosition);
    }
    return state;
  }

  private pileDropState(
    sourcePileId: string,
    x: number,
    y: number,
    dragged: HTMLElement,
    newPosition: DeskPilePosition,
  ) {
    const state = this.plugin.deskService.snapshot;
    const targetId = this.pileMergeTarget(sourcePileId, x, y, dragged);
    return targetId === null
      ? setPilePosition(state, sourcePileId, newPosition)
      : mergePiles(state, sourcePileId, targetId);
  }

  private pileMergeTarget(
    sourcePileId: string,
    x: number,
    y: number,
    dragged: HTMLElement,
  ): string | null {
    const target = this.elementsBelowPoint(x, y, dragged)
      .find((element) =>
        element.matches(".slipbox-desk-pile") &&
        (element as HTMLElement).dataset.pileId !== sourcePileId,
      ) as HTMLElement | undefined;
    return target !== undefined && isPointInPileMergeRegion(target, x, y)
      ? target.dataset.pileId ?? null
      : null;
  }

  private async confirmMerge(
    sourcePileId: string,
    targetPileId: string,
  ): Promise<void> {
    const state = this.plugin.deskService.snapshot;
    const { unfiledPileLabel } = this.plugin.settings;
    const source = pileLabel(state, sourcePileId, unfiledPileLabel);
    const target = pileLabel(state, targetPileId, unfiledPileLabel);
    if (!(await promptForConfirmation(
      this.app,
      "Merge piles?",
      `The cards in “${source}” go to the end of “${target}”, and the name “${source}” is removed.`,
      "Merge piles",
    ))) {
      return;
    }
    const current = this.plugin.deskService.snapshot;
    if (mergeTargetsChanged(state, current, sourcePileId, targetPileId)) {
      new Notice("The piles changed. Review them before merging.");
      return;
    }
    await this.plugin.deskService.replace(mergePiles(current, sourcePileId, targetPileId));
  }

  private updateCardDropCues(
    event: PointerEvent,
    sourcePileId: string,
    dragged: HTMLElement,
  ): void {
    this.clearDropCues(dragged);
    const elements = this.elementsBelowPoint(
      event.clientX,
      event.clientY,
      dragged,
    );
    const targetPile = cardDropTargetPile(elements, sourcePileId);
    if (targetPile === null) {
      return;
    }
    targetPile.addClass(
      targetPile.dataset.pileId === sourcePileId
        ? "is-reorder-target"
        : "is-card-drop-target",
    );
    const targetCard = elements.find(
      (element) => element.matches(".slipbox-desk-card"),
    );
    targetCard?.addClass("is-insertion-target");
  }

  private updatePileDropCues(
    event: PointerEvent,
    sourcePileId: string,
    dragged: HTMLElement,
  ): void {
    this.clearDropCues(dragged);
    const target = this.elementsBelowPoint(
      event.clientX,
      event.clientY,
      dragged,
    ).find((element) =>
      element.matches(".slipbox-desk-pile") &&
      (element as HTMLElement).dataset.pileId !== sourcePileId,
    ) as HTMLElement | undefined;
    if (target === undefined) {
      return;
    }
    if (isPointInPileMergeRegion(target, event.clientX, event.clientY)) {
      target.addClass("is-merge-target");
    }
  }

  private elementsBelowPoint(
    x: number,
    y: number,
    dragged: HTMLElement,
  ): Element[] {
    dragged.addClass("slipbox-ignore-pointer-events");
    try {
      return dragged.doc.elementsFromPoint(x, y);
    } finally {
      dragged.removeClass("slipbox-ignore-pointer-events");
    }
  }

  private positionAtPoint(
    x: number,
    y: number,
    coordinateElement: HTMLElement | null = this.pilesAnchorEl,
    hitBoundsElement: HTMLElement | null = null,
  ): DeskPilePosition | null {
    const rect = coordinateElement?.getBoundingClientRect();
    const hitBounds = (hitBoundsElement ?? this.workspaceEl)
      ?.getBoundingClientRect();
    if (rect === undefined || hitBounds === undefined) {
      return null;
    }
    return pilePositionAtWorkspacePoint(x, y, rect, hitBounds);
  }

  positionDeckCardAtPoint(
    x: number,
    y: number,
  ): DeskPilePosition | null {
    const rect = this.pilesAnchorEl?.getBoundingClientRect();
    const hitBounds = this.workspaceEl?.getBoundingClientRect();
    if (rect === undefined || hitBounds === undefined) {
      return null;
    }
    return pileHeaderPositionAtWorkspacePoint(x, y, rect, hitBounds);
  }

  private renderedPilePosition(
    pile: HTMLElement | null,
  ): DeskPilePosition | null {
    const anchor = this.pilesAnchorEl;
    if (pile === null || anchor === null) {
      return null;
    }
    const pileRect = pile.getBoundingClientRect();
    const anchorRect = anchor.getBoundingClientRect();
    return {
      x:
        pileRect.left + pileRect.width / 2 -
        (anchorRect.left + anchorRect.width / 2),
      y:
        pileRect.top + pileRect.height / 2 -
        (anchorRect.top + anchorRect.height / 2),
    };
  }

  private clearDropCues(except?: HTMLElement): void {
    this.rootEl?.querySelectorAll<HTMLElement>(
      ".is-dragging, .is-merge-target, .is-reorder-target, " +
      ".is-card-drop-target, .is-insertion-target",
    ).forEach((element) => {
      if (element === except) {
        return;
      }
      element.removeClasses([
        "is-dragging",
        "is-merge-target",
        "is-reorder-target",
        "is-card-drop-target",
        "is-insertion-target",
      ]);
      element.setCssProps({ translate: "" });
    });
    this.rootEl?.removeClass("is-dragging-item");
  }

  private moveToAdjacentPile(cardRef: string, offset: -1 | 1): void {
    this.moveAndFocus((state) => {
      const position = cardPosition(state, cardRef);
      const target = position === null
        ? undefined
        : state.piles[position.pileIndex + offset];
      return target === undefined
        ? state
        : moveCardBetweenPiles(state, cardRef, target.id);
    }, cardRef);
  }

  /** The Desk can change while a menu is open, so moves start from its latest state. */
  private moveAndFocus(
    move: (state: DeskState) => DeskState,
    cardRef: string,
  ): void {
    void this.actions.runAfterEditing("desk-menu-move-card", async () => {
      await this.plugin.deskService.replace(move(this.plugin.deskService.snapshot));
      const ownerWindow = this.rootEl?.win;
      ownerWindow?.requestAnimationFrame(() => {
        findDeskCard(this.rootEl, cardRef)?.focus({ preventScroll: true });
      });
    });
  }

  private scheduleCardClick(action: () => void): void {
    this.cancelPendingCardClick();
    const ownerWindow = this.rootEl?.win;
    if (ownerWindow === undefined) {
      return;
    }
    this.pendingCardClickWindow = ownerWindow;
    this.pendingCardClickTimer = ownerWindow.setTimeout(() => {
      this.pendingCardClickTimer = null;
      this.pendingCardClickWindow = null;
      action();
    }, DESK_SINGLE_CLICK_DELAY_MS);
  }

  private cancelPendingCardClick(): void {
    if (
      this.pendingCardClickTimer !== null &&
      this.pendingCardClickWindow !== null
    ) {
      this.pendingCardClickWindow.clearTimeout(this.pendingCardClickTimer);
      this.pendingCardClickTimer = null;
      this.pendingCardClickWindow = null;
    }
  }
}

function isPointInPileMergeRegion(
  pile: HTMLElement,
  x: number,
  y: number,
): boolean {
  const rect = pile.getBoundingClientRect();
  const relativeX = (x - rect.left) / Math.max(1, rect.width);
  const relativeY = (y - rect.top) / Math.max(1, rect.height);
  return (
    relativeX > 0.2 && relativeX < 0.8 &&
    relativeY > 0.2 && relativeY < 0.8
  );
}
