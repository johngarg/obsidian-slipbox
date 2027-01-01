import {
  Component,
  ItemView,
  MarkdownRenderer,
  Notice,
  Platform,
  Scope,
  TFile,
  WorkspaceLeaf,
  setIcon,
  type Menu,
} from "obsidian";
import { CardDimensionsController } from "./card-dimensions.js";
import { CardLinkPresenter } from "./card-link-presenter.js";
import { deckAxis, deckCardDimensions } from "./deck-axis.js";
import { DeckBookmarkTabs, type DeckBookmarkTab } from "./deck-bookmark-tabs.js";
import { DeckCardDragController } from "./deck-card-drag.js";
import { DeckFrameScheduler } from "./deck-frame.js";
import { DeckInlineEditor } from "./deck-inline-editor.js";
import type { DeckGeometry } from "./deck-motion.js";
import {
  deckRenderWindow,
  deckRenderedIndices,
  deckTransitionIntersects,
} from "./deck-render-window.js";
import { DeckTransition, type DeckSelectionMotion } from "./deck-transition.js";
import { DECK_WHEEL_GESTURE_IDLE_MS, DeckWheelController } from "./deck-wheel.js";
import { findDeskCard, getResizeObserver } from "./dom.js";
import { resolvedDeckKeybindings } from "./settings.js";
import { errorMessage } from "./value-utils.js";
import { ViewedCardRenderer } from "./viewed-card-renderer.js";

import { applyCardColor } from "./card-color.js";
import {
  showCardContextMenu,
  type CardContextMenuOptions,
} from "./card-context-menu.js";
import {
  configureRenderedCardBody,
  shouldRenderAutomaticBacklinks,
} from "./card-display.js";
import {
  cardFocusDeleted,
  deckCardFocus,
  deskCardFocus,
  moveDeckFocusWithAnchor,
  redirectViewedCardGhostFocus,
  renameCardFocus,
  viewedCardFocus,
  type CardFocus,
} from "./card-focus.js";
import {
  CardFooterManager,
  type CardFooterEnvironment,
} from "./card-footer.js";
import {
  renderCardHeaderButtons,
  type CardHeaderButtonController,
} from "./card-header-buttons.js";
import type { CardIndexRuntime } from "./card-index-runtime.js";
import type { FiledCard } from "./card-index.js";
import { showCardSignatureOverflowMenu } from "./card-signature-overflow.js";
import { CardSignatureManager, type CardSignatureEnvironment } from "./card-signature.js";
import { cardHeaderTitle } from "./card-title.js";
import { clearCardTooltip, setCardTooltip } from "./card-tooltip.js";
import {
  canRunDeckAction,
  deskToggleFocusTarget,
} from "./deck-actions.js";
import {
  DEFAULT_DECK_MAP_VISIBILITY,
  deckMapIsVisible,
  toggleDeckMapVisibility,
  type DeckMapVisibility,
} from "./deck-chrome.js";
import {
  findAddressInitialIndex,
  type PendingDeckCommandCompletion,
} from "./deck-commands.js";
import { DeckMapController } from "./deck-map-controller.js";
import { type DeckMapCard } from "./deck-map.js";
import {
  adjacentBookmarkIndex,
  bookmarkEdgeTargets,
  cardMotionStyle,
  cardStackOrder,
  setCardMotionOpacity,
  setCardStackOrder,
} from "./deck-motion.js";
import {
  deckAnchorCenterX,
  deckAnchorCenterY,
  deckPositionAxes,
  resolvedDeckVerticalPosition,
  type DeckPositionAxes,
  type DeckPositionMode,
  type DeckPositionTarget,
} from "./deck-position.js";
import {
  DeckShortcutController,
  type PendingDeckCommandCompletionResult,
} from "./deck-shortcut-controller.js";
import {
  DeckViewport,
} from "./deck-viewport.js";
import { returnTargetsChanged } from "./desk-confirmation.js";
import { resolveDeskPlaceDrop, type DeskPlace } from "./desk-drop.js";
import {
  collapseAllPiles,
  cyclePileTopCard,
  deskCardIsShown,
  deskHasFiledCards,
  namedPilesWithFiledCards,
  pileTopCard,
  placeFiledCardInPileOrdinal,
  type DeskPile,
} from "./desk-state.js";
import {
  DeskRenderer,
  type DeskViewHost,
} from "./desk-view.js";
import {
  updateInlineFilingEditor,
} from "./filing-editor.js";
import {
  filingPreviewFocusPath,
  initialFilingAddress,
} from "./filing-preview.js";
import type { FilingService } from "./filing-service.js";
import {
  FilingSession,
  type FilingResolution,
  type FilingSessionSnapshot,
  type FilingSourceSurface,
} from "./filing-session.js";
import {
  consumeDeckEscape,
  dispatchInlineAwareDeckAction,
  resolveDeckEscapeAction,
  shouldBeginDeckPan,
} from "./inline-edit-interactions.js";
import type { InlineEditRegistry } from "./inline-edit-registry.js";
import {
  LocalBranchProjector,
  LocalBranchProjectorCache,
  localBranchTargets,
  type LocalBranchModel,
  type LocalBranchMovement,
  type LocalBranchTarget,
} from "./local-branch-model.js";
import { LocalBranchViewController } from "./local-branch-view.js";
import {
  BookmarksModal,
  promptForConfirmation,
  promptForLocalBranchDeparture,
  promptForLocalBranchTarget,
} from "./modals.js";
import {
  pathIsAtOrBelow,
  renamePathReference,
} from "./path-reference.js";
import {
  cyclePileFocusTarget,
  pileFocusLocationForSwap,
  swapPileFocusTarget,
  wrappedPileCardNeighbour,
  type PileFocusLocation,
  type PileNavigationDirection,
} from "./pile-navigation.js";
import { applyRenderedBranchLinkOutlines } from "./rendered-branch-links.js";
import {
  type CardButtonSurface,
  type SlipboxAction,
  type SlipboxSettings,
} from "./settings.js";
import {
  ViewedCardSession,
  type ViewedCardReturnTarget,
} from "./viewed-card.js";
import { deckTopForPileAnchor } from "./workspace-layout.js";

export const DECK_VIEW_TYPE = "slipbox-deck";

export interface DeckViewHost extends DeskViewHost {
  readonly settings: SlipboxSettings;
  readonly filingService: FilingService;
  readonly inlineEdits: InlineEditRegistry<DeckView>;
  readonly indexRuntime: CardIndexRuntime;
  readonly startupDeckPositionMode: DeckPositionMode;
  setCardSpread(value: number): void;
  openPilesSidebar(): Promise<void>;
  /** The sidebar marks the focused pile of the current Desk. */
  pileFocusChanged(): void;
  toggleDeckOrientation(): Promise<void>;
  showIssues(): Promise<void>;
}

const PILES_BUTTON_LABEL = "Open piles sidebar";
const LAYOUT_MEASUREMENT_RETRIES = 2;
const SPACE_RECENTER_DURATION_MS = 180;
const VIEWPORT_CENTER_DURATION_MS = 180;

interface DeckViewGeometry extends DeckGeometry {
  readonly anchorCenterX: number;
  readonly anchorCenterY: number;
  readonly timestamp: number;
}

interface CardActionTarget {
  readonly file: TFile;
  readonly card: FiledCard | null;
  readonly surface: CardButtonSurface;
  readonly pileId?: string;
}

export type DeckRefreshReason = "full" | "index" | "ordering" | "piles";

export class DeckView extends ItemView {
  /**
   * Slipbox is a static surface, not a navigable one.
   *
   * Leaving this at the default lets Obsidian navigate the Slipbox leaf away,
   * which is what an Escape arriving from a modal does, and what makes
   * `getLeaf(false)` treat the Slipbox leaf as reusable when opening a note.
   * The Deck's own Escape containment cannot prevent the first case, because
   * neither the view scope nor the content-element listener receives a
   * keystroke while a modal holds focus.
   */
  override navigation = false;
  private readonly deckViewport = new DeckViewport((path) => this.plugin.index.filedIndexForPath(path));
  private cardFocus: CardFocus | null = null;
  private lastFocusedPileId: string | null = null;
  private lastPileFocusWasViewed = false;
  private readonly filingSession: FilingSession;
  private readonly viewedCardSession = new ViewedCardSession();
  private stageEl: HTMLElement | null = null;
  private spaceEl: HTMLElement | null = null;
  private deckCardsEl: HTMLElement | null = null;
  private deckInFront = false;
  private renderedCards: HTMLElement[] = [];
  private readonly deckInteractivity = new WeakMap<HTMLElement, boolean>();
  private renderComponents = new Map<string, Component>();
  private cardScrollPositions = new Map<string, number>();
  private readonly drawerTransition = new DeckTransition();
  private readonly wheelController = new DeckWheelController();
  private wheelGestureTimer: number | null = null;
  private readonly deckFrames = new DeckFrameScheduler({
    request: (callback) => this.contentEl.win.requestAnimationFrame(callback),
    cancel: (handle) => this.contentEl.win.cancelAnimationFrame(handle),
    flush: (changed) => this.flushDeckMotion(changed),
  });
  private readonly bookmarkEdgeTabs = new DeckBookmarkTabs(clearCardTooltip);
  private readonly cardHeaderControllers = new Map<HTMLElement, CardHeaderButtonController>();
  private pointerLastX: number | null = null;
  private pointerLastY: number | null = null;
  private spaceOffsetX = 0;
  private spaceOffsetY = 0;
  private spaceRecenteringTimer: number | null = null;
  private viewportCenteringFrame: number | null = null;
  /** A pile to show once the Desk has been laid out. */
  private pendingPileId: string | null = null;
  private pendingPileCard?: string | undefined;
  private pilesButtonEl?: HTMLElement;
  private renderRefreshPending = false;
  private renderRefreshFrame: number | null = null;
  private renderRefreshRunning = false;
  private renderRefreshQueued = false;
  private renderVersion = 0;
  private deckRenderVersion = 0;
  private deckShellEl: HTMLElement | null = null;
  private deckMapController: DeckMapController | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private cardDimensions: CardDimensionsController | null = null;
  private positioningFrame: number | null = null;
  private positioningRetriesRemaining = 0;
  private readonly cardFooters: CardFooterManager;
  private readonly cardSignatures: CardSignatureManager;
  private readonly localBranchView: LocalBranchViewController;
  private readonly localBranchProjectors = new LocalBranchProjectorCache();
  private readonly deskRenderer: DeskRenderer;
  private readonly shortcutController: DeckShortcutController;
  private deckMapVisibility: DeckMapVisibility = DEFAULT_DECK_MAP_VISIBILITY;
  private viewedFocusFromDeckNavigation = false;

  private readonly links: CardLinkPresenter;
  private readonly viewedCard: ViewedCardRenderer;
  private readonly inlineEditor: DeckInlineEditor;
  private readonly cardDrag: DeckCardDragController;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly plugin: DeckViewHost,
  ) {
    super(leaf);
    this.links = new CardLinkPresenter({
      app: this.app, index: this.plugin.index, cards: this.plugin.cards,
      settings: () => this.plugin.settings,
      preview: (event, target, linktext, sourcePath) => this.previewLink(event, target, linktext, sourcePath),
      activate: (path) => this.jumpToPath(path),
      runAfterEditing: (reason, action) => this.inlineEditor.runAfter(reason, action),
    });
    this.filingSession = new FilingSession({
      resolve: (file, sourcePath, address) =>
        this.resolveFiling(file, sourcePath, address),
    });
    this.shortcutController = new DeckShortcutController({
      root: this.contentEl,
      isMacOS: Platform.isMacOS,
      isActive: () => this.app.workspace.getActiveViewOfType(DeckView) === this,
      isFilingInputFocused: () => this.isFilingInputFocused,
      bindings: () => resolvedDeckKeybindings(this.plugin.settings),
      lastEvent: () => this.app.lastEvent,
      canRun: (action) => this.canRunAction(action),
      run: (action) => this.runAction(action),
      completePending: (completion) =>
        this.completePendingDeckCommand(completion),
      showNotice: (message, duration) => {
        new Notice(message, duration);
      },
    });
    const footerEnvironment: CardFooterEnvironment = {
      app: this.app,
      leaf: this.leaf,
      hoverSource: DECK_VIEW_TYPE,
      previewLinksOnHover: () => this.plugin.settings.previewLinksOnHover,
      followLinksFromCards: () => this.plugin.settings.followLinksFromCards,
      showTooltips: () => this.plugin.settings.showTooltips,
      isOnDesk: (file) => this.plugin.deskService.contains(file.path),
      runAction: (action, target) => this.runAction(action, target),
      runAfterEditing: (reason, action) => {
        void this.inlineEditor.runAfter(reason, action);
      },
    };
    this.cardFooters = new CardFooterManager(footerEnvironment);
    const signatureEnvironment: CardSignatureEnvironment = {
      showBranchLabels: () => this.plugin.settings.showBranchLabels,
      showTooltips: () => this.plugin.settings.showTooltips,
      previewLinksOnHover: () => this.plugin.settings.previewLinksOnHover,
      followLinksFromCards: () => this.plugin.settings.followLinksFromCards,
      branchesForPath: (path) => this.links.branchesForPath(path),
      preview: (event, target, branch, targetPath) => {
        this.previewLink(event, target, branch.linktext, targetPath);
      },
      activate: (branch) => this.jumpToPath(branch.sourcePath),
      showOverflowMenu: showCardSignatureOverflowMenu,
      runAfterEditing: (reason, action) => {
        void this.inlineEditor.runAfter(reason, action);
      },
    };
    this.cardSignatures = new CardSignatureManager(signatureEnvironment);
    this.viewedCard = new ViewedCardRenderer({
      app: this.app, index: this.plugin.index, cards: this.plugin.cards,
      bookmarks: this.plugin.bookmarks, session: this.viewedCardSession, links: this.links,
      footer: footerEnvironment, signature: signatureEnvironment,
      settings: () => this.plugin.settings, stage: () => this.stageEl,
      filing: () => this.filingSession.snapshot,
      deskPosition: (path) => this.plugin.deskService.positionOf(path),
      isFocused: (path) => this.cardFocus?.surface === "viewed" && this.cardFocus.path === path,
      focus: (path) => this.setCardFocus(viewedCardFocus(path, this.plugin.deskService.positionOf(path)?.pileId)),
      filingFocusChanged: (focused) => {
        this.shortcutController.setSuspended(focused);
        if (focused) this.restoreFilingSourceFocus();
      },
      updateFilingInput: (value) => this.updateFilingInput(value),
      confirmFiling: () => this.confirmFiling(), cancelFiling: () => this.cancelFiling(),
      previewFilingPlacement: () => this.previewFilingPlacement(),
      applyFilingGuidance: (input, guidance) => this.applyFilingGuidance(input, guidance),
      runAction: (action) => this.runAction(action),
      runCardAction: (action, path, surface) => this.runCardAction(action, path, surface),
      editCardOnDesk: (file) => this.editCardOnDesk(file),
      jumpToPath: (path) => this.jumpToPath(path),
      showCardMenu: (event, file, address, surface, returnSurface) => this.showCardMenu(event, file, address, surface, returnSurface),
    });
    this.inlineEditor = new DeckInlineEditor({
      index: this.plugin.index, cards: this.plugin.cards, registry: this.plugin.inlineEdits,
      settings: () => this.plugin.settings, desk: () => this.plugin.deskService.snapshot,
      bookmarks: () => this.plugin.bookmarks.items, viewed: () => this.viewedCardSession.snapshot,
      isActive: () => this.app.workspace.getActiveViewOfType(DeckView) === this,
      filingActive: () => this.filingSession.isActive,
      acquire: (path) => this.plugin.inlineEdits.acquire(path, this),
      release: (path) => this.plugin.inlineEdits.release(path, this),
      rename: (oldPath, newPath) => this.plugin.inlineEdits.rename(oldPath, newPath, this),
      renamed: (oldPath, newPath) => {
        const component = this.renderComponents.get(oldPath);
        if (component !== undefined) {
          this.renderComponents.delete(oldPath);
          this.renderComponents.set(newPath, component);
        }
      },
      suspendShortcuts: (suspended) => this.shortcutController.setSuspended(suspended),
      unloadMarkdown: () => this.viewedCard.unloadMarkdown(),
      refresh: () => this.refresh(),
      rerenderEdited: (file, body, scroll) => this.rerenderEditedPath(file, body, scroll),
      rerenderDesk: (file) => this.deskRenderer.rerenderPath(file),
      refreshLinkMetadata: () => this.refreshInlineEditLinkMetadata(),
      focusAfterFinish: (path) => {
        const target = this.viewedCardSession.isViewing(path) ? this.viewedCard.cardEl : null;
        (target ?? this.contentEl).focus({ preventScroll: true });
      },
      restoreSurface: async (draft) => {
        this.viewedCardSession.open(draft.path, draft.returnTarget);
        this.assignCardFocus(viewedCardFocus(draft.path, this.plugin.deskService.positionOf(draft.path)?.pileId));
        await this.renderDeck(false);
        return this.viewedCard.bodyEl;
      },
    });
    this.localBranchView = new LocalBranchViewController({
      activeDocument: this.contentEl.ownerDocument,
      canShowView: () => this.canShowLocalBranchView(),
      placement: () => this.plugin.settings.branchViewPlacement,
      orientation: () => this.plugin.settings.deckOrientation,
      showTooltips: () => this.plugin.settings.showTooltips,
      previewLinksOnHover: () => this.plugin.settings.previewLinksOnHover,
      setIcon,
      modelForPath: (path, expandedDepartureIds) =>
        this.localBranchModel(path, expandedDepartureIds),
      chooseDeparture: (departures) =>
        promptForLocalBranchDeparture(this.app, departures),
      preview: (
        event: MouseEvent,
        target: HTMLElement | SVGElement,
        destination: LocalBranchTarget,
        sourcePath: string,
      ) => {
        const file = this.plugin.index.fileAtPath(destination.path);
        this.previewLink(event, target, file === undefined
          ? destination.path : this.app.metadataCache.fileToLinktext(file, sourcePath), sourcePath);
      },
      activate: (targets) => this.activateLocalBranchTargets(targets),
      runAfterEditing: (reason: string, action: () => void | Promise<void>) => {
        void this.inlineEditor.runAfter(reason, action);
      },
    });
    this.deskRenderer = new DeskRenderer(this.app, this.plugin, {
      addDeckOrderingMenuItems: (menu) => this.addDeckOrderingMenuItems(menu),
      jumpToFiledCard: (path) => this.jumpToPath(path),
      updateFilingInput: (value) => this.updateFilingInput(value),
      confirmFiling: () => void this.confirmFiling(),
      cancelFiling: () => void this.cancelFiling(),
      previewFilingPlacement: () => void this.previewFilingPlacement(),
      filingInputFocusChanged: (focused) => {
        this.shortcutController.setSuspended(focused);
        if (focused) {
          this.restoreFilingSourceFocus();
        }
      },
      focusViewedCard: () => this.viewedCard.focus(),
      focusDeskCard: (path, pileId) => this.focusDeskCard(path, pileId),
      isDeskCardFocused: (path, pileId) =>
        this.cardFocus?.surface === "desk" &&
        this.cardFocus.path === path &&
        this.cardFocus.pileId === pileId,
      canRunAction: (action) => this.canRunAction(action),
      runAction: (action) => this.runAction(action),
      runCardAction: (action, path, pileId) =>
        this.runCardAction(action, path, "desk", pileId),
      runAfterEditing: (reason, action) =>
        this.inlineEditor.runAfter(reason, action),
      previewLink: (event, link, linktext, sourcePath) => {
        this.previewLink(event, link, linktext, sourcePath);
      },
    });
    this.cardDrag = new DeckCardDragController({
      root: this.contentEl, desk: this.plugin.deskService, index: this.plugin.index,
      stage: () => this.stageEl, space: () => this.spaceEl, cardsContainer: () => this.deckCardsEl,
      orientation: () => this.plugin.settings.deckOrientation,
      label: (path) => this.plugin.cards.filedLabel(path),
      offset: () => ({ x: this.spaceOffsetX, y: this.spaceOffsetY }),
      panTo: (x, y) => { this.spaceOffsetX = x; this.spaceOffsetY = y; this.applySpaceOffset(); },
      cancelMotion: () => { this.cancelViewportCentering(); this.cancelSpaceRecentering(); },
      afterPan: () => { if (this.stageEl !== null) this.renderBookmarkEdgeTabs(this.stageEl); },
      updateBranchPosition: () => this.localBranchView.updatePosition(),
      positionAtPoint: (x, y) => this.deskRenderer.positionDeckCardAtPoint(x, y),
      assignFocus: (path, pileId) => this.assignCardFocus(deskCardFocus(path, pileId)),
      runAfterEditing: (reason, action) => this.inlineEditor.runAfter(reason, action),
    });
    this.registerEvent(
      this.app.workspace.on("css-change", () => {
        this.cardDimensions?.invalidate();
        this.cardFooters.scheduleLayout();
        this.viewedCard.footers.scheduleLayout();
        this.cardSignatures.scheduleLayout();
        this.viewedCard.signatures.scheduleLayout();
        this.deskRenderer.scheduleBranchLayout();
      }),
    );
    this.scope = new Scope(this.app.scope);
    this.scope.register([], "Escape", (event) =>
      this.handleDeckEscape(event) ? false : undefined);
  }

  getViewType(): string {
    return DECK_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Slipbox Desk";
  }

  override getIcon(): string {
    return "archive";
  }

  override async onOpen(): Promise<void> {
    this.contentEl.addClass("slipbox-deck-view");
    this.contentEl.tabIndex = 0;
    this.pilesButtonEl = this.addAction("layers", PILES_BUTTON_LABEL, () => {
      void this.plugin.openPilesSidebar();
    });
    this.labelPilesButton();
    this.register(this.shortcutController.connect());
    const ownerWindow = this.contentEl.ownerDocument.defaultView;
    this.registerDomEvent(this.contentEl, "keydown", (event) => {
      if (this.handleDeckEscape(event)) {
        return;
      }
      if (
        this.filingSession.isActive &&
        event.key === "Tab" &&
        event.shiftKey &&
        event.target !== this.filingInput
      ) {
        event.preventDefault();
        this.restoreFilingSourceFocus();
        this.focusFilingInputNow();
      }
    }, { capture: true });
    this.registerDomEvent(
      this.contentEl.ownerDocument,
      "pointerdown",
      (event) => this.inlineEditor.handlePointerDown(event),
      { capture: true },
    );
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => {
        if (this.inlineEditor.isEditing && leaf !== this.leaf) {
          void this.finishInlineEditing("active-leaf-change");
        }
      }),
    );
    this.registerEvent(
      this.app.workspace.on("file-open", () => {
        if (this.inlineEditor.isEditing) {
          void this.finishInlineEditing("file-open");
        }
      }),
    );
    this.registerEvent(
      this.app.workspace.on("window-open", () => {
        if (this.inlineEditor.isEditing) {
          void this.finishInlineEditing("popout-window-open");
        }
      }),
    );
    this.registerEvent(
      this.app.workspace.on("window-close", () => {
        if (this.inlineEditor.isEditing) {
          void this.finishInlineEditing("popout-window-close");
        }
      }),
    );
    if (ownerWindow !== null) {
      this.registerDomEvent(ownerWindow, "blur", () => {
        if (this.inlineEditor.isEditing) {
          void this.finishInlineEditing("window-blur");
        }
      });
    }
    this.registerDomEvent(this.contentEl.ownerDocument, "visibilitychange", () => {
      if (
        this.inlineEditor.isEditing &&
        this.contentEl.ownerDocument.visibilityState === "hidden"
      ) {
        void this.finishInlineEditing("view-hidden");
      }
    });
    this.observeDeckSize();
    await this.refresh();
    await this.inlineEditor.restoreDetached();
  }

  override async onClose(): Promise<void> {
    await this.finishInlineEditing("view-close");
    this.inlineEditor.dispose();
    this.cardDrag.dispose();
    this.cancelViewportCentering();
    this.cancelSpaceRecentering();
    this.cardFooters.clear();
    this.cardSignatures.clear();
    this.localBranchView.disconnect();
    this.deskRenderer.clear();
    this.clearCardHeaderButtonControllers();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.cardDimensions?.dispose();
    this.cardDimensions = null;
    this.rememberScrollPositions();
    this.unloadRenderComponents();
    this.deckFrames.cancel();
    if (this.positioningFrame !== null) {
      this.contentEl.win.cancelAnimationFrame(this.positioningFrame);
      this.positioningFrame = null;
    }
    this.positioningRetriesRemaining = 0;
    this.cancelRenderWindowRefresh();
    this.bookmarkEdgeTabs.clear();
    this.drawerTransition.reset();
    this.resetWheelGesture();
    this.filingSession.reset();
    this.deckViewport.reset();
    this.renderVersion++;
    this.deckRenderVersion++;
    this.viewedCardSession.reset();
    this.viewedCard.clear();
    this.stageEl = null;
    this.spaceEl = null;
    this.deckCardsEl = null;
    this.cardFocus = null;
    this.viewedFocusFromDeckNavigation = false;
    this.lastFocusedPileId = null;
    this.lastPileFocusWasViewed = false;
    this.pendingPileId = null;
    this.spaceOffsetX = 0;
    this.spaceOffsetY = 0;
    this.renderedCards = [];
    this.deckMapController?.dispose();
    this.deckMapController = null;
    this.deckShellEl = null;
  }

  override onResize(): void {
    this.cardDimensions?.invalidate();
    this.scheduleCardPositioning();
    this.cardFooters.scheduleLayout();
    this.viewedCard.footers.scheduleLayout();
    this.cardSignatures.scheduleLayout();
    this.viewedCard.signatures.scheduleLayout();
    this.deskRenderer.scheduleBranchLayout();
    this.deckMapController?.refreshLayout();
    this.viewedCard.constrain();
  }

  get activeCard(): FiledCard | null {
    const anchorPath = this.deckViewport.anchorPath;
    if (anchorPath === null) {
      return null;
    }
    return this.plugin.index.filedByPath(anchorPath) ?? null;
  }

  get focusedCardFile(): TFile | null {
    return this.cardFocus === null
      ? null
      : this.plugin.index.fileAtPath(this.cardFocus.path) ?? null;
  }

  get focusedFiledCard(): FiledCard | null {
    const file = this.focusedCardFile;
    return file === null ? null : this.plugin.index.filedByFile(file) ?? null;
  }

  get focusedDeckCardPath(): string | null {
    return this.cardFocus?.surface === "deck" ? this.cardFocus.path : null;
  }

  private assignCardFocus(focus: CardFocus | null): void {
    const viewedPath = this.viewedCardSession.snapshot?.path ?? null;
    const viewedPosition = viewedPath === null
      ? null
      : this.plugin.deskService.positionOf(viewedPath);
    const redirectedFromDeckNavigation =
      focus?.surface === "deck" && focus.path === viewedPath;
    const resolved = redirectViewedCardGhostFocus(
      focus,
      viewedPath,
      viewedPosition?.pileId,
    );
    const previous = this.cardFocus;
    this.cardFocus = resolved;
    this.viewedFocusFromDeckNavigation =
      redirectedFromDeckNavigation && resolved?.surface === "viewed";
    if (resolved?.surface === "desk" && resolved.pileId !== undefined) {
      this.lastFocusedPileId = resolved.pileId;
      this.lastPileFocusWasViewed = false;
    } else if (resolved?.surface === "viewed") {
      this.lastPileFocusWasViewed = resolved.pileId !== undefined;
      if (resolved.pileId !== undefined) {
        this.lastFocusedPileId = resolved.pileId;
      }
    }
    if (
      previous?.pileId !== resolved?.pileId ||
      (resolved?.pileId !== undefined && previous?.path !== resolved.path)
    ) {
      this.plugin.pileFocusChanged();
    }
  }

  private setCardFocus(focus: CardFocus | null): void {
    this.assignCardFocus(focus);
    if (this.cardFocus?.surface === "desk") {
      this.deskRenderer.prioritizePreview(this.cardFocus.path);
    }
    this.applyCardFocusClasses();
  }

  private focusDeskCard(path: string, pileId: string): void {
    if (this.viewedCardSession.isViewing(path)) {
      this.viewedCard.focus();
      return;
    }
    this.setCardFocus(deskCardFocus(path, pileId));
  }

  /**
   * Focus a card that is currently placed on the Desk.
   *
   * Call this only after the Desk has been rendered, so that the focus classes
   * land on a mounted card. Returns false when the path is not on the Desk.
   */
  focusDeskCardAtPath(path: string): boolean {
    const position = this.plugin.deskService.positionOf(path);
    if (position === null) {
      return false;
    }
    this.focusDeskCard(path, position.pileId);
    return true;
  }

  private pendingPull?: { file: TFile; refresh: Promise<void> };

  private async toggleFocusedCardOnDesk(
    card: FiledCard,
    focusPulledCard: boolean,
  ): Promise<void> {
    const wasOnDesk = this.plugin.deskService.contains(card.file.path);
    const focusTarget = deskToggleFocusTarget(
      this.cardFocus?.surface ?? null,
      wasOnDesk,
      focusPulledCard,
    );

    if (focusTarget === "deck") {
      if (this.cardFocus?.surface === "viewed") {
        if (this.viewedCardSession.remove(card.path) !== null) {
          this.viewedCard.clear();
        }
      }
      this.deckViewport.navigate(card.path, this.plugin.index.snapshot.filed);
      this.assignCardFocus(deckCardFocus(card.path));
    }

    // Assign logical focus immediately when possible. A queued index refresh
    // can postpone the pull, so a fast edit must wait for that same file.
    const refresh = this.plugin.deskService.toggleFile(card.file);
    if (!wasOnDesk) this.pendingPull = { file: card.file, refresh };
    if (focusTarget === "desk") {
      const position = this.plugin.deskService.positionOf(card.path);
      if (position !== null) {
        this.assignCardFocus(deskCardFocus(card.path, position.pileId));
      }
    }
    try {
      await refresh;
    } finally {
      if (this.pendingPull?.refresh === refresh) delete this.pendingPull;
    }

    if (focusTarget !== "desk" || !this.focusDeskCardAtPath(card.path)) {
      return;
    }
    findDeskCard(this.stageEl, card.path)?.focus({ preventScroll: true });
  }

  private focusDeckCard(path: string): void {
    if (this.plugin.index.filedByPath(path) === undefined) {
      return;
    }
    if (path !== this.deckViewport.anchorPath) {
      this.selectCardWithoutMoving(path);
    }
    if (this.viewedCardSession.isViewing(path)) {
      this.viewedCard.focus();
      return;
    }
    this.setCardFocus(deckCardFocus(path));
  }

  private viewedCardReturnTargetForFocus(): ViewedCardReturnTarget | null {
    if (this.cardFocus?.surface === "deck") {
      return { surface: "deck" };
    }
    if (
      this.cardFocus?.surface === "desk" &&
      this.cardFocus.pileId !== undefined
    ) {
      return { surface: "desk", pileId: this.cardFocus.pileId };
    }
    return null;
  }

  /** The pile that holds the focused card, if any. */
  get focusedPileId(): string | null {
    return this.cardFocus?.pileId ?? null;
  }

  /** The focused card, when it belongs to a pile. */
  get focusedDeskCardPath(): string | null {
    return this.focusedPileId === null ? null : this.cardFocus?.path ?? null;
  }

  /** Finish any open edit in this view before changing the Desk from elsewhere. */
  runAfterEditing(
    reason: string,
    action: () => void | Promise<void>,
  ): Promise<boolean> {
    return this.inlineEditor.runAfter(reason, action);
  }

  /**
   * Bring a pile into view and focus its top card, leaving it open or closed.
   * With a path, focus that card of the pile, and bring it into view if open.
   */
  async goToPile(pileId: string, path?: string): Promise<void> {
    await this.inlineEditor.runAfter("go-to-pile", () => {
      this.showPile(pileId, path);
    });
  }

  /** Open a pile at one of its cards. Returns false if an open edit prevents it. */
  async goToCard(pileId: string, path: string): Promise<boolean> {
    return this.inlineEditor.runAfter("go-to-card", async () => {
      const desk = this.plugin.deskService;
      // A single card is already in full view.
      if (desk.pathsInPile(pileId).length > 1 && !desk.isPileExpanded(pileId)) {
        await desk.setPileExpanded(pileId, true);
      }
      this.showPile(pileId, path);
    });
  }

  /** Run an action that shows a card, for a card chosen outside this view. */
  async runDeskCardAction(
    action: SlipboxAction,
    pileId: string,
    path: string,
  ): Promise<void> {
    if (action === "file-card" && this.viewedCardSession.isViewing(path)) {
      this.runCardAction(action, path, "viewed");
    } else if (action === "show-card-in-deck" || await this.goToCard(pileId, path)) {
      this.runCardAction(action, path, "desk", pileId);
    }
  }

  /** See `DeskRenderer.previewListedCard`. */
  previewListedCard(
    path: string,
    x: number,
    y: number,
    elements: readonly Element[],
  ): DeskPlace | null {
    return this.deskRenderer.previewListedCard(path, x, y, elements);
  }

  clearListedCardPreview(): void {
    this.deskRenderer.clearListedCardPreview();
  }

  /** Drop a card from the Piles sidebar on this Desk, and select it here. */
  async dropListedCard(path: string, place: DeskPlace): Promise<void> {
    await this.inlineEditor.runAfter("piles-card-to-desk", async () => {
      const desk = this.plugin.deskService;
      // The card can leave the Desk during the drag, for example when its note goes.
      const result = desk.contains(path)
        ? resolveDeskPlaceDrop(desk.snapshot, path, place, desk.createPileId())
        : null;
      if (result === null) {
        return;
      }
      this.app.workspace.setActiveLeaf(this.leaf, { focus: true });
      this.contentEl.focus({ preventScroll: true });
      this.focusDeskCard(result.focusPath, result.pileId);
      await desk.replace(result.state);
    });
  }

  private showPile(pileId: string, path?: string): void {
    this.contentEl.focus({ preventScroll: true });
    this.focusPileNavigationTarget({ surface: "desk", pileId }, path);
    this.pendingPileId = pileId;
    this.pendingPileCard = path;
    this.showPendingPile();
  }

  private showPendingPile(): void {
    const pileId = this.pendingPileId;
    if (pileId === null) {
      return;
    }
    if (!this.plugin.deskService.snapshot.piles.some((pile) => pile.id === pileId)) {
      this.pendingPileId = null;
      return;
    }
    // Stop other movement first, so the pile is measured where it will rest.
    this.cancelViewportCentering();
    this.cancelSpaceRecentering();
    const pan = this.deskRenderer.panToPile(pileId, this.pendingPileCard);
    if (pan === null) {
      return;
    }
    this.pendingPileId = null;
    if (pan.x === 0 && pan.y === 0) {
      return;
    }
    this.moveSpaceTo(this.spaceOffsetX + pan.x, this.spaceOffsetY + pan.y);
    if (this.stageEl !== null) {
      this.renderBookmarkEdgeTabs(this.stageEl);
    }
  }

  private pileFocusLocation(): PileFocusLocation | null {
    if (this.cardFocus?.surface === "deck") {
      return { surface: "deck" };
    }
    if (
      (this.cardFocus?.surface === "desk" ||
        this.cardFocus?.surface === "viewed") &&
      this.cardFocus.pileId !== undefined
    ) {
      return { surface: "desk", pileId: this.cardFocus.pileId };
    }
    return null;
  }

  private focusPileNavigationTarget(
    target: PileFocusLocation,
    preferredPath?: string,
  ): void {
    if (target.surface === "deck") {
      const anchorPath = this.deckViewport.anchorPath;
      if (anchorPath !== null) {
        if (this.viewedCardSession.isViewing(anchorPath)) {
          this.viewedCard.focus();
        } else {
          this.setCardFocus(deckCardFocus(anchorPath));
        }
      }
      return;
    }
    const pile = this.plugin.deskService.snapshot.piles.find((candidate) =>
      candidate.id === target.pileId
    );
    const preferred = preferredPath === undefined
      ? undefined
      : pile?.cards.find((card) => card.cardRef === preferredPath);
    const card = preferred ?? (pile === undefined ? undefined : pileTopCard(pile));
    if (pile !== undefined && card !== undefined) {
      this.focusDeskCard(card.cardRef, pile.id);
    }
  }

  private cyclePileFocus(direction: PileNavigationDirection): void {
    const target = cyclePileFocusTarget(
      this.focusablePiles.map((pile) => pile.id),
      this.pileFocusLocation(),
      this.deckViewport.anchorPath !== null,
      direction,
    );
    if (target !== null) {
      this.focusPileNavigationTarget(target);
    }
  }

  private swapDeckPileFocus(): void {
    const current = pileFocusLocationForSwap(
      this.cardFocus,
      this.cardFocus?.surface === "viewed"
        ? this.viewedCardSession.snapshot?.returnTarget.surface ?? null
        : null,
    );
    if (current === null) {
      return;
    }
    const target = swapPileFocusTarget(
      this.focusablePiles.map((pile) => pile.id),
      current,
      this.lastFocusedPileId,
      this.deckViewport.anchorPath !== null,
    );
    if (target !== null) {
      const viewedPath = target.surface === "desk" &&
          this.lastPileFocusWasViewed &&
          this.lastFocusedPileId === target.pileId &&
          this.viewedCardSession.snapshot !== null
        ? this.viewedCardSession.snapshot.path
        : undefined;
      this.focusPileNavigationTarget(target, viewedPath);
    }
  }

  private toggleFocusedPile(): void {
    if (
      this.cardFocus?.surface !== "desk" ||
      this.cardFocus.pileId === undefined
    ) {
      return;
    }
    const pileId = this.cardFocus.pileId;
    if (!this.plugin.deskService.snapshot.piles.some((pile) => pile.id === pileId)) {
      return;
    }
    const expanded = this.plugin.deskService.isPileExpanded(pileId);
    void this.plugin.deskService.setPileExpanded(pileId, !expanded);
  }

  private moveFocusWithinPile(direction: PileNavigationDirection): void {
    if (
      this.cardFocus?.surface !== "desk" ||
      this.cardFocus.pileId === undefined
    ) {
      return;
    }
    const pile = this.plugin.deskService.snapshot.piles.find((candidate) =>
      candidate.id === this.cardFocus?.pileId
    );
    if (pile === undefined) {
      return;
    }
    if (!this.plugin.deskService.isPileExpanded(pile.id)) {
      const next = cyclePileTopCard(
        this.plugin.deskService.snapshot,
        pile.id,
        direction,
      );
      if (next !== this.plugin.deskService.snapshot) {
        void this.plugin.deskService.replace(next);
      }
      return;
    }
    const target = wrappedPileCardNeighbour(pile, this.cardFocus.path, direction);
    if (target !== null) {
      this.setCardFocus(deskCardFocus(target, pile.id));
    }
  }

  private followViewportAnchor(previousPath: string | null): void {
    const path = this.deckViewport.anchorPath;
    if (path === null || path === previousPath) {
      return;
    }
    this.assignCardFocus(moveDeckFocusWithAnchor(
      this.cardFocus,
      path,
      this.viewedFocusFromDeckNavigation,
    ));
  }

  private applyCardFocusClasses(): void {
    const anchorPath = this.deckViewport.anchorPath;
    for (const card of this.renderedCards) {
      const path = card.dataset.path;
      card.toggleClass("is-deck-anchor", path === anchorPath);
      card.toggleClass(
        "is-card-focused",
        path !== undefined &&
        this.cardFocus?.surface === "deck" &&
        this.cardFocus.path === path,
      );
    }
    this.deskRenderer.updateCardFocus(this.cardFocus);
    if (this.viewedCard.cardEl !== null) {
      const viewed = this.viewedCardSession.snapshot;
      this.viewedCard.cardEl.toggleClass(
        "is-card-focused",
        viewed !== null &&
        this.cardFocus?.surface === "viewed" &&
        this.cardFocus.path === viewed.path,
      );
    }
  }

  private reconcileCardFocus(): void {
    // A sidebar action or another pane can return the card. End its large
    // view before choosing focus so the Deck card no longer acts as a ghost.
    const viewed = this.viewedCardSession.snapshot;
    const viewedPosition = viewed === null
      ? null
      : this.plugin.deskService.positionOf(viewed.path);
    if (viewed !== null) {
      this.viewedCardSession.reconcileAvailability(
        viewedPosition !== null && this.plugin.index.fileAtPath(viewed.path) !== undefined,
      );
    }
    const focus = this.cardFocus;
    const anchorPath = this.deckViewport.anchorPath;
    if (focus?.surface === "deck" && anchorPath !== null) {
      this.assignCardFocus(deckCardFocus(anchorPath));
      return;
    }
    if (focus?.surface === "viewed" && this.viewedCardSession.isViewing(focus.path)) {
      this.assignCardFocus(viewedCardFocus(focus.path, viewedPosition?.pileId));
      return;
    }
    if (focus?.surface === "desk") {
      const { snapshot } = this.plugin.deskService;
      const position = this.plugin.deskService.positionOf(focus.path);
      const pile = position === null ? undefined : snapshot.piles[position.pileIndex];
      if (pile !== undefined) {
        if (deskCardIsShown(snapshot, focus.path)) {
          // The card can have moved to another pile in the sidebar.
          if (pile.id !== focus.pileId) {
            this.assignCardFocus(deskCardFocus(focus.path, pile.id));
          }
          return;
        }
        const top = pileTopCard(pile);
        if (top !== undefined) {
          this.assignCardFocus(deskCardFocus(top.cardRef, pile.id));
          return;
        }
      }
    }
    if (anchorPath !== null) {
      this.assignCardFocus(deckCardFocus(anchorPath));
      return;
    }
    const firstPile = this.focusablePiles[0];
    const firstCard = firstPile === undefined ? undefined : pileTopCard(firstPile);
    this.assignCardFocus(firstPile !== undefined && firstCard !== undefined
      ? deskCardFocus(firstCard.cardRef, firstPile.id)
      : null);
  }

  private get filingInput(): HTMLInputElement | null {
    return this.filingSession.snapshot?.sourceSurface === "viewed"
      ? this.viewedCard.filingEditor?.input ?? null
      : this.deskRenderer.filingInput;
  }

  private get isFilingInputFocused(): boolean {
    const input = this.filingInput;
    return input !== null && input.ownerDocument.activeElement === input;
  }

  private focusFilingInput(): void {
    const input = this.filingInput;
    input?.win.requestAnimationFrame(() => this.focusFilingInputNow());
  }

  private focusFilingInputNow(): void {
    const input = this.filingInput;
    if (input === null) {
      return;
    }
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
  }

  private updateRenderedFilingState(state: FilingSessionSnapshot): void {
    this.deskRenderer.updateFilingState(state);
    if (this.viewedCard.filingEditor !== null) {
      updateInlineFilingEditor(this.viewedCard.filingEditor, state);
      this.applyFilingGuidance(this.viewedCard.filingEditor.input, state.guidance);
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

  private resolveFiling(
    file: TFile,
    sourcePath: string,
    address: string,
  ): FilingResolution {
    if (
      file.path !== sourcePath ||
      this.plugin.index.fileAtPath(sourcePath) !== file
    ) {
      return { kind: "missing" };
    }
    if (!this.plugin.cards.isUnfiled(file)) {
      return { kind: "not-unfiled" };
    }
    const duplicatePaths = this.plugin.index.filedAtAddress(address).map(
      (card) => card.path,
    );
    return {
      kind: "ready",
      preview: this.plugin.filingService.preview(file, address),
      duplicatePaths,
      duplicatesBlocked:
        this.plugin.settings.duplicateAddresses === "problem" && duplicatePaths.length > 0,
    };
  }

  handlePathRename(oldPath: string, newPath: string): void {
    this.inlineEditor.handlePathRename(oldPath, newPath);
    this.deckViewport.renamePath(oldPath, newPath);
    this.cardFocus = renameCardFocus(this.cardFocus, oldPath, newPath);
    this.cardScrollPositions = new Map(
      [...this.cardScrollPositions].map(([path, scroll]) => [
        renamePathReference(path, oldPath, newPath),
        scroll,
      ]),
    );
    this.filingSession.renamePath(oldPath, newPath);
    const renamedViewedPath = this.viewedCardSession.renamePath(
      oldPath,
      newPath,
    );
    if (renamedViewedPath !== null && this.viewedCard.cardEl !== null) {
      this.viewedCard.cardEl.dataset.path = renamedViewedPath;
    }
  }

  handlePathDeletion(deletedPath: string): void {
    const editingPath = this.inlineEditor.path;
    this.inlineEditor.handlePathDeletion(deletedPath);
    if (this.deckViewport.anchorPath !== editingPath) {
      this.deckViewport.deletePath(deletedPath);
    }
    if (cardFocusDeleted(this.cardFocus, deletedPath)) {
      this.cardFocus = null;
    }
    for (const path of this.cardScrollPositions.keys()) {
      if (pathIsAtOrBelow(path, deletedPath)) {
        this.cardScrollPositions.delete(path);
      }
    }
    this.filingSession.deletePath(deletedPath);
    if (this.viewedCardSession.deletePath(deletedPath, editingPath) !== null) {
      this.viewedCard.clear();
    }
  }

  canRunCommandAction(action: SlipboxAction): boolean {
    return this.shortcutController.canRunCommand(action);
  }

  runCommandAction(action: SlipboxAction): boolean {
    return this.shortcutController.runCommand(action);
  }

  private handleDeckEscape(event: KeyboardEvent): boolean {
    if (this.app.workspace.getActiveViewOfType(DeckView) !== this) {
      return false;
    }
    const action = resolveDeckEscapeAction(event, {
      editing: this.inlineEditor.isEditing,
      pendingCommand: this.shortcutController.hasPendingCommand,
      filing: this.filingSession.canCancel,
    });
    if (action === null) {
      return false;
    }
    consumeDeckEscape(event);

    if (action === "finish-editing") {
      void this.finishInlineEditing("escape");
    } else if (action === "cancel-pending-command") {
      this.shortcutController.cancelPendingCommand();
    } else if (action === "cancel-filing") {
      void this.cancelFiling();
    }
    return true;
  }

  canRunAction(action: SlipboxAction, target?: FiledCard): boolean {
    return this.canRunActionForTarget(
      action,
      target === undefined
        ? null
        : { file: target.file, card: target, surface: "deck" },
    );
  }

  private canRunActionForTarget(
    action: SlipboxAction,
    target: CardActionTarget | null,
  ): boolean {
    if (action === "confirm-filing") {
      return this.filingSession.canConfirm;
    }
    if (action === "cancel-filing") {
      return this.filingSession.canCancel;
    }
    const filed = this.plugin.index.snapshot.filed;
    const active = this.activeCard;
    const activeIndex = active === null
      ? -1
      : this.plugin.index.filedIndexForPath(active.path);
    const needsBookmarkTarget =
      action === "previous-bookmark" || action === "next-bookmark";
    const bookmarkIndices = needsBookmarkTarget && activeIndex >= 0
      ? this.bookmarkIndices()
      : [];
    const focusedFile = target?.file ?? this.focusedCardFile;
    const focusedFiled = target === null
      ? this.focusedFiledCard
      : target.card;
    const focusedSurface = target?.surface ?? this.cardFocus?.surface ?? null;
    const focusedPosition = focusedFile === null
      ? null
      : this.plugin.deskService.positionOf(focusedFile.path);
    const focusedDeskPosition = focusedSurface === "desk"
      ? focusedPosition
      : null;
    const localBranchMovement = localBranchMovementForAction(action);
    return canRunDeckAction(action, {
      hasActiveCard: activeIndex >= 0,
      hasPreviousCard: activeIndex > 0,
      hasNextCard: activeIndex >= 0 && activeIndex < filed.length - 1,
      hasLocalBranchTarget:
        localBranchMovement !== null &&
        this.localBranchTargetsForMovement(localBranchMovement).length > 0,
      canToggleLocalBranchView:
        activeIndex >= 0 &&
        this.canShowLocalBranchView(),
      hasPreviousBookmark:
        action === "previous-bookmark" &&
        adjacentBookmarkIndex(bookmarkIndices, activeIndex, -1) !== null,
      hasNextBookmark:
        action === "next-bookmark" &&
        adjacentBookmarkIndex(bookmarkIndices, activeIndex, 1) !== null,
      hasProblems: this.plugin.index.snapshot.issues.length > 0,
      filing: this.filingSession.isActive,
      hasFocusedCard: focusedFile !== null,
      focusedCardFiled: focusedFiled !== null,
      focusedCardUnfiled:
        focusedFile !== null &&
        focusedFiled === null &&
        focusedSurface !== "deck",
      focusedSurface,
      viewedReturnSurface: focusedSurface === "viewed"
        ? this.viewedCardSession.snapshot?.returnTarget.surface ?? null
        : null,
      focusedCardOnDesk: focusedPosition !== null,
      canMoveDeskCardLeft:
        focusedDeskPosition !== null && focusedDeskPosition.cardIndex > 0,
      canMoveDeskCardRight:
        focusedDeskPosition !== null &&
        focusedDeskPosition.cardIndex < focusedDeskPosition.pileSize - 1,
      hasDeskPiles: this.focusablePiles.length > 0,
      hasExpandedPiles:
        this.plugin.deskService.snapshot.expandedPileIds.length > 0,
      hasFiledDeskCards: deskHasFiledCards(this.plugin.deskService.snapshot),
    });
  }

  runAction(action: SlipboxAction, target?: FiledCard): boolean {
    return this.runActionForTarget(
      action,
      target === undefined
        ? null
        : { file: target.file, card: target, surface: "deck" },
    );
  }

  private runCardAction(
    action: SlipboxAction,
    path: string,
    surface: CardButtonSurface,
    pileId?: string,
  ): boolean {
    const file = this.plugin.index.fileAtPath(path);
    if (file === undefined) {
      return false;
    }
    return this.runActionForTarget(action, {
      file,
      card: this.plugin.index.filedByFile(file) ?? null,
      surface,
      ...(pileId === undefined ? {} : { pileId }),
    });
  }

  private runActionForTarget(
    action: SlipboxAction,
    target: CardActionTarget | null,
  ): boolean {
    if (!this.canRunActionForTarget(action, target)) {
      return false;
    }
    const file = target?.file ?? this.focusedCardFile;
    const card = target === null ? this.focusedFiledCard : target.card;
    return dispatchInlineAwareDeckAction(
      {
        editing: this.inlineEditor.isEditing,
        starting: this.inlineEditor.isStarting,
      },
      (semanticAction) => this.inlineEditor.runAfter(
        `deck-action:${action}`,
        semanticAction,
      ),
      () => this.performAction(action, file, card, target),
    );
  }

  private performAction(
    action: SlipboxAction,
    file: TFile | null,
    card: FiledCard | null,
    target: CardActionTarget | null,
  ): void {
    const movement = localBranchMovementForAction(action);
    if (movement !== null) {
      this.navigateLocalBranch(movement);
      return;
    }
    switch (action) {
      case "previous-card":
        this.moveBy(-1);
        break;
      case "next-card":
        this.moveBy(1);
        break;
      case "toggle-local-branch-view":
        this.localBranchView.toggleVisibility();
        break;
      case "previous-bookmark":
        this.jumpToAdjacentBookmark(-1);
        break;
      case "next-bookmark":
        this.jumpToAdjacentBookmark(1);
        break;
      case "forward-ten-cards":
        this.moveBy(10);
        break;
      case "backward-ten-cards":
        this.moveBy(-10);
        break;
      case "toggle-deck-orientation":
        void this.plugin.toggleDeckOrientation().catch((error: unknown) => {
          const message = errorMessage(error);
          new Notice(`Could not save Slipbox Desk settings: ${message}`);
        });
        break;
      case "position-deck-left":
        this.positionDeck("left");
        break;
      case "position-deck-right":
        this.positionDeck("right");
        break;
      case "position-deck":
        this.shortcutController.beginPositionCommand();
        break;
      case "position-deck-top":
        this.positionDeck("top");
        break;
      case "centre-card":
        this.positionDeck("centered");
        break;
      case "position-deck-bottom":
        this.positionDeck("bottom");
        break;
      case "first-card":
        this.goToDeckBoundary("start");
        break;
      case "last-card":
        this.goToDeckBoundary("end");
        break;
      case "open-note":
        if (file !== null) {
          void this.plugin.cards.open(file);
        }
        break;
      case "copy-link":
        if (card !== null) {
          void this.plugin.cards.copyLink(card);
        }
        break;
      case "toggle-desk":
        if (card !== null) {
          void this.toggleFocusedCardOnDesk(card, target === null);
        }
        break;
      case "toggle-desk-without-focus":
        if (card !== null) {
          void this.toggleFocusedCardOnDesk(card, false);
        }
        break;
      case "toggle-bookmark":
        if (card !== null) {
          void this.toggleCardBookmark(card.path);
        }
        break;
      case "find-address-first":
        this.shortcutController.beginAddressCommand();
        break;
      case "pull-into-pile":
        this.shortcutController.beginPileCommand();
        break;
      case "next-pile":
        this.cyclePileFocus(1);
        break;
      case "previous-pile":
        this.cyclePileFocus(-1);
        break;
      case "swap-deck-pile":
        this.swapDeckPileFocus();
        break;
      case "toggle-pile":
        this.toggleFocusedPile();
        break;
      case "previous-card-in-pile":
        this.moveFocusWithinPile(-1);
        break;
      case "next-card-in-pile":
        this.moveFocusWithinPile(1);
        break;
      case "toggle-deck-map":
        this.deckMapVisibility = toggleDeckMapVisibility(
          this.deckMapVisibility,
          this.plugin.settings.showDeckMap,
        );
        this.reconcileDeckMap();
        break;
      case "bookmarks":
        this.showBookmarks();
        break;
      case "problems":
        void this.plugin.showIssues();
        break;
      case "confirm-filing":
        void this.confirmFiling();
        break;
      case "cancel-filing":
        void this.cancelFiling();
        break;
      case "edit-card":
        if (file !== null) {
          void this.editCardOnDesk(file);
        }
        break;
      case "show-card-in-deck":
        if (card !== null) {
          void this.showFocusedCardInDeck(card.path);
        }
        break;
      case "toggle-viewed-card":
        if (
          target?.surface === "viewed" &&
          this.viewedCardSession.isViewing(target.file.path)
        ) {
          void this.closeViewedCard();
        } else if (target === null && this.cardFocus?.surface === "viewed") {
          void this.closeViewedCard();
        } else if (file !== null) {
          let returnTarget: ViewedCardReturnTarget | null;
          if (target?.surface === "desk") {
            const pileId = target.pileId ??
              this.plugin.deskService.positionOf(file.path)?.pileId;
            returnTarget = pileId === undefined
              ? null
              : { surface: "desk", pileId };
          } else if (target?.surface === "deck") {
            returnTarget = { surface: "deck" };
          } else {
            returnTarget = this.viewedCardReturnTargetForFocus();
          }
          if (returnTarget !== null) {
            void this.viewCard(file, returnTarget, false);
          }
        }
        break;
      case "file-card":
        if (file !== null) {
          if (
            target?.surface === "viewed" ||
            (target === null && this.cardFocus?.surface === "viewed")
          ) {
            void this.beginFilingViewedCard(file);
          } else {
            void this.startFiling(file);
          }
        }
        break;
      case "move-desk-card-left":
        if (target?.surface === "desk") {
          void this.plugin.deskService.moveCardBy(target.file.path, -1);
        } else if (target === null && this.cardFocus?.surface === "desk") {
          void this.plugin.deskService.moveCardBy(this.cardFocus.path, -1);
        }
        break;
      case "move-desk-card-right":
        if (target?.surface === "desk") {
          void this.plugin.deskService.moveCardBy(target.file.path, 1);
        } else if (target === null && this.cardFocus?.surface === "desk") {
          void this.plugin.deskService.moveCardBy(this.cardFocus.path, 1);
        }
        break;
      case "delete-card":
        if (file !== null) {
          void this.deleteFocusedCard(file);
        }
        break;
      case "collapse-all-piles":
        void this.plugin.deskService.replace(
          collapseAllPiles(this.plugin.deskService.snapshot),
        );
        break;
      case "return-all-filed-cards":
        void this.returnAllFiledCards(card);
        break;
    }
  }

  private async returnAllFiledCards(card: FiledCard | null): Promise<void> {
    const before = this.plugin.deskService.snapshot;
    const names = namedPilesWithFiledCards(before);
    if (names.length > 0 && !(await promptForConfirmation(
      this.app,
      "Return all filed cards?",
      `This also takes the filed cards out of ${
        names.map((name) => `“${name}”`).join(", ")
      }. Named piles stay on the Desk, and no notes are deleted.`,
      "Return cards",
    ))) {
      return;
    }
    if (returnTargetsChanged(before, this.plugin.deskService.snapshot)) {
      new Notice("The piles changed. Review them before returning filed cards.");
      return;
    }
    if (
      card !== null &&
      this.cardFocus?.surface === "desk" &&
      this.plugin.deskService.contains(card.file.path)
    ) {
      this.deckViewport.navigate(
        card.path,
        this.plugin.index.snapshot.filed,
      );
      this.assignCardFocus(deckCardFocus(card.path));
    }
    await this.plugin.deskService.clearFiledCards();
  }

  /** Focus needs a card, so navigation passes over empty piles. */
  private get focusablePiles(): readonly DeskPile[] {
    return this.plugin.deskService.snapshot.piles.filter((pile) =>
      pile.cards.length > 0);
  }

  /** Obsidian gives the button a tooltip, which has to follow the setting. */
  private labelPilesButton(): void {
    if (this.pilesButtonEl !== undefined) {
      setCardTooltip(
        this.pilesButtonEl,
        PILES_BUTTON_LABEL,
        this.plugin.settings.showTooltips,
        { placement: "bottom" },
      );
    }
  }

  async refresh(reason: DeckRefreshReason = "full"): Promise<void> {
    if (reason !== "piles") this.labelPilesButton();
    if (reason === "piles") {
      const patched = this.deskRenderer.updatePiles(this.viewedCardSession.snapshot?.path ?? null, () => {
        if (this.filingSession.isActive || this.inlineEditor.isEditing || this.inlineEditor.isStarting) return false;
        this.reconcileCardFocus();
        return true;
      });
      if (patched) return;
      reason = "full";
    }
    const update = this.inlineEditor.onRefresh(reason);
    if (update === "defer") return;
    if (update === "metadata") {
      this.refreshInlineEditLinkMetadata();
      return;
    }
    const restoreFilingInputFocus = this.isFilingInputFocused;
    this.cancelViewportCentering();
    this.filingSession.refresh();
    this.reconcileScrollPositions();
    this.deckViewport.reconcile(
      this.plugin.index.snapshot.filed,
      reason === "ordering",
    );
    this.reconcileCardFocus();
    await this.renderDeck(
      !this.filingSession.isActive || restoreFilingInputFocus,
    );
  }

  async startFiling(
    file: TFile,
    sourceSurface: FilingSourceSurface = "desk",
  ): Promise<void> {
    const deskPosition = this.plugin.deskService.positionOf(file.path);
    if (sourceSurface === "viewed" && this.viewedCardSession.isViewing(file.path)) {
      this.assignCardFocus(viewedCardFocus(file.path, deskPosition?.pileId));
    } else if (deskPosition !== null) {
      this.assignCardFocus(deskCardFocus(file.path, deskPosition.pileId));
    }
    if (
      sourceSurface === "desk" &&
      deskPosition !== null &&
      !deskCardIsShown(this.plugin.deskService.snapshot, file.path)
    ) {
      await this.plugin.deskService.setPileExpanded(deskPosition.pileId, true);
    }
    const initialAddress = initialFilingAddress(this.activeCard);
    this.filingSession.start(file, sourceSurface, initialAddress);
    await this.renderDeck();
    this.focusFilingInput();
  }

  async cancelFiling(): Promise<void> {
    const cancellation = this.filingSession.cancel();
    if (cancellation === null) {
      return;
    }
    await this.renderDeck(false);
    if (
      cancellation.sourceSurface === "viewed" &&
      this.viewedCardSession.isViewing(cancellation.sourcePath)
    ) {
      this.viewedCard.focus();
    }
    new Notice("Filing cancelled. The card remains in its pile.");
  }

  handleCardSpreadChanged(): void {
    this.positionCards();
    this.queueRenderWindowRefresh();
    if (this.stageEl !== null) {
      this.renderBookmarkEdgeTabs(this.stageEl);
    }
    this.scheduleCardPositioning();
  }

  async goToPath(path: string): Promise<void> {
    await this.navigateToPath(path);
  }

  async jumpToPath(path: string): Promise<void> {
    if (this.plugin.index.filedByPath(path) === undefined) {
      new Notice(`Card ${path} is missing or invalid.`);
      return;
    }
    await this.navigateToPath(path);
  }

  private jumpToAdjacentBookmark(direction: -1 | 1): void {
    const activeIndex = this.plugin.index.filedIndexForPath(
      this.deckViewport.anchorPath,
    );
    const targetIndex = adjacentBookmarkIndex(
      this.bookmarkIndices(),
      activeIndex,
      direction,
    );
    const target = targetIndex === null
      ? undefined
      : this.plugin.index.snapshot.filed[targetIndex];
    if (target !== undefined) {
      void this.jumpToPath(target.path);
    }
  }

  async addBookmarkToCurrent(): Promise<void> {
    const path = this.focusedDeckCardPath;
    if (path === null) {
      new Notice("Focus a Deck card before adding a bookmark.");
      return;
    }
    await this.plugin.bookmarks.add(path);
  }

  async removeBookmark(path: string): Promise<void> {
    await this.plugin.bookmarks.remove(path);
  }

  private showBookmarks(): void {
    new BookmarksModal(this.app, this.plugin.bookmarks.items, {
      currentPath: this.focusedDeckCardPath,
      isAvailable: (path) => this.plugin.index.filedByPath(path) !== undefined,
      label: (path) => this.plugin.cards.filedLabel(path),
      visit: (path) => void this.jumpToPath(path),
      addCurrent: () => this.addBookmarkToCurrent(),
      remove: (path) => this.removeBookmark(path),
    }).open();
  }

  private showCardMenu(
    event: MouseEvent,
    file: TFile,
    address: string | null,
    surface: CardContextMenuOptions["surface"],
    viewedReturnSurface: CardContextMenuOptions["viewedReturnSurface"] = null,
  ): void {
    showCardContextMenu({
      app: this.app,
      event,
      file,
      address,
      surface,
      viewedReturnSurface,
      source: DECK_VIEW_TYPE,
      leaf: this.leaf,
      title: this.plugin.cards.title(file),
      bookmarked: address !== null &&
        this.plugin.bookmarks.at(file.path) !== undefined,
      onDesk: this.plugin.deskService.contains(file.path),
      ...(surface === "deck"
        ? { addSurfaceItems: (menu: Menu) => this.addDeckOrderingMenuItems(menu) }
        : {}),
      run: (action) => this.runAction(action),
    });
  }

  private addDeckOrderingMenuItems(menu: Menu): void {
    for (const front of [true, false]) {
      menu.addItem((item) => {
        item
          .setTitle(front ? "Bring Deck to front" : "Send Deck to back")
          .setIcon(front ? "bring-to-front" : "send-to-back")
          .setSection("slipbox-deck-order")
          .setDisabled(this.deckInFront === front)
          .onClick(() => this.inlineEditor.runAfter("deck-layer-order", () => {
            this.setDeckInFront(front);
          }));
      });
    }
  }

  private setDeckInFront(front: boolean): void {
    // This pane's ordering is session-only and never moves cards or Branch View.
    this.deckInFront = front;
    this.deckCardsEl?.toggleClass("is-in-front", front);
  }

  handleBookmarksChanged(): void {
    this.updateBookmarkUi();
  }

  finishInlineEditing(reason: string): Promise<boolean> {
    return this.inlineEditor.finish(reason);
  }

  private async viewCard(
    file: TFile,
    returnTarget: ViewedCardReturnTarget,
    editImmediately: boolean,
  ): Promise<void> {
    if (!this.plugin.deskService.contains(file.path)) {
      new Notice("Put the card on the Desk before viewing it.");
      return;
    }
    if (this.filingSession.isActive) {
      new Notice("Finish filing before viewing another card.");
      return;
    }
    if (!this.viewedCardSession.isViewing(file.path)) {
      const viewed = await this.inlineEditor.runAfter(
        "view-card",
        async () => {
          this.viewedCard.rememberScroll();
          this.viewedCardSession.open(file.path, returnTarget);
          await this.renderDeck(false);
        },
      );
      if (!viewed) {
        return;
      }
    }
    this.viewedCard.focus();
    if (editImmediately && this.viewedCard.bodyEl !== null) {
      await this.inlineEditor.begin(file, this.viewedCard.bodyEl);
    }
  }

  private async editCardOnDesk(file: TFile): Promise<void> {
    if (this.pendingPull?.file === file) await this.pendingPull.refresh;
    if (!this.plugin.deskService.contains(file.path)) {
      new Notice("Put the card on the Desk before editing it.");
      return;
    }
    if (this.filingSession.isActive) {
      new Notice("Finish filing before editing a card body.");
      return;
    }
    let position = this.plugin.deskService.positionOf(file.path);
    if (position === null) {
      new Notice("Could not find the card on the Desk.");
      return;
    }
    if (!deskCardIsShown(this.plugin.deskService.snapshot, file.path)) {
      await this.plugin.deskService.setPileExpanded(position.pileId, true);
      position = this.plugin.deskService.positionOf(file.path);
      if (position === null) {
        new Notice("Could not find the card on the Desk.");
        return;
      }
    }
    const returnTarget: ViewedCardReturnTarget = {
      surface: "desk",
      pileId: position.pileId,
    };
    if (!this.viewedCardSession.isViewing(file.path)) {
      await this.viewCard(file, returnTarget, true);
      return;
    }

    if (this.viewedCardSession.retarget(returnTarget)) {
      await this.renderDeck(false);
    }
    this.viewedCard.focus();
    await this.inlineEditor.begin(file, this.viewedCard.bodyEl);
  }

  private async closeViewedCard(): Promise<void> {
    const viewed = this.viewedCardSession.snapshot;
    if (viewed === null) {
      return;
    }
    const filing = this.filingSession.snapshot;
    if (
      filing?.sourceSurface === "viewed" &&
      filing.sourcePath === viewed.path
    ) {
      new Notice("Finish or cancel filing before closing the viewed card.");
      return;
    }
    await this.inlineEditor.runAfter("close-viewed-card", async () => {
      if (!this.viewedCardSession.isViewing(viewed.path)) {
        return;
      }
      const position = this.plugin.deskService.positionOf(viewed.path);
      const closure = this.viewedCardSession.close({
        deckAvailable: this.plugin.index.filedByPath(viewed.path) !== undefined,
        ...(position === null ? {} : { deskPileId: position.pileId }),
      });
      if (closure === null) {
        return;
      }
      this.viewedCard.clear();
      const returnTarget = closure.returnTarget;
      if (returnTarget?.surface === "deck") {
        this.deckViewport.navigate(
          closure.path,
          this.plugin.index.snapshot.filed,
        );
        this.assignCardFocus(deckCardFocus(closure.path));
      } else if (returnTarget?.surface === "desk") {
        this.assignCardFocus(deskCardFocus(closure.path, returnTarget.pileId));
      } else {
        this.assignCardFocus(null);
        this.reconcileCardFocus();
      }
      await this.renderDeck(false);
      const deskCard = returnTarget?.surface === "desk"
        ? findDeskCard(this.stageEl, closure.path)
        : null;
      (deskCard ?? this.contentEl).focus({ preventScroll: true });
    });
  }

  private refreshInlineEditLinkMetadata(): void {
    const backlinksForPath = (path: string) =>
      this.plugin.index.backlinksForPath(path);
    this.cardFooters.refreshBacklinks(backlinksForPath);
    this.viewedCard.footers.refreshBacklinks(backlinksForPath);
    this.refreshBranchPresentation();
  }

  refreshBranchPresentation(): void {
    this.cardSignatures.refreshBranches();
    this.viewedCard.signatures.refreshBranches();
    this.deskRenderer.refreshBranchMetadata();
    this.refreshBranchLinkOutlines();
    this.deskRenderer.refreshBranchLinkOutlines();
    this.localBranchView.refresh();
  }

  private localBranchModel(
    path: string,
    expandedDepartureId: string | null = null,
  ): LocalBranchModel | null {
    const snapshot = this.plugin.index.snapshot;
    const settings = this.plugin.settings;
    const projector = this.localBranchProjectors.projectorFor({
      snapshot,
      titleSource: settings.titleSource,
      titleProperty: settings.titleProperty,
      create: () => new LocalBranchProjector({
        cards: snapshot.filed.map((card) => ({
          path: card.path,
          address: card.address,
          title: this.plugin.cards.title(card.file),
        })),
        inferred: snapshot.inferredStructure,
        explicit: snapshot.explicitBranches,
      }),
    });
    return projector.modelForPath(path, expandedDepartureId);
  }

  private canShowLocalBranchView(): boolean {
    return (
        this.plugin.settings.inferAddressBranches ||
        this.plugin.settings.explicitBranchLinks
      );
  }

  private localBranchTargetsForMovement(
    movement: LocalBranchMovement,
  ): readonly LocalBranchTarget[] {
    const active = this.activeCard;
    return active === null
      ? []
      : localBranchTargets(this.localBranchModel(active.path), movement);
  }

  private navigateLocalBranch(movement: LocalBranchMovement): void {
    void this.activateLocalBranchTargets(
      this.localBranchTargetsForMovement(movement),
    );
  }

  private async activateLocalBranchTargets(
    targets: readonly LocalBranchTarget[],
  ): Promise<void> {
    const unique = [...new Map(targets.map((target) => [target.path, target])).values()];
    if (unique.length === 0) {
      return;
    }
    const target = unique.length === 1
      ? unique[0] ?? null
      : await promptForLocalBranchTarget(this.app, unique);
    if (target !== null) {
      await this.jumpToPath(target.path);
    }
  }

  private async rerenderEditedPath(
    file: TFile,
    target: HTMLElement,
    scrollTop: number,
  ): Promise<void> {
    if (!target.isConnected) {
      return;
    }
    target.empty();
    target.removeClasses(["is-inline-editing", "has-inline-edit-error"]);
    target.addClass("markdown-rendered");
    const effectiveScrollTop = configureRenderedCardBody(
      target,
      this.plugin.settings.allowCardScrolling,
      scrollTop,
    );
    if (
      this.viewedCardSession.isViewing(file.path) &&
      target.closest(".slipbox-viewed-card") !== null
    ) {
      this.viewedCardSession.setScrollTop(file.path, effectiveScrollTop);
      await this.viewedCard.renderBody(file, target);
      return;
    }
    const filed = this.plugin.index.filedByFile(file);
    if (filed === undefined) {
      return;
    }
    if (this.plugin.settings.allowCardScrolling) {
      this.cardScrollPositions.set(file.path, effectiveScrollTop);
    } else {
      this.cardScrollPositions.delete(file.path);
    }
    await this.renderMarkdownCard(filed, target, this.deckRenderVersion);
  }

  private async navigateToPath(path: string, returnToReadingPosition = false): Promise<boolean> {
    const targetIndex = this.plugin.index.filedIndexForPath(path);
    if (targetIndex < 0) {
      new Notice(`Card ${path} is missing or invalid.`);
      return false;
    }
    this.cancelViewportCentering();
    const previousAnchor = this.deckViewport.anchorPath;
    if (returnToReadingPosition && this.plugin.settings.deckStackModel === "drawer") {
      this.beginDrawerReadingReturn();
    } else {
      this.beginDrawerTransition();
    }
    this.deckViewport.navigateToIndex(targetIndex, this.plugin.index.snapshot.filed);
    this.followViewportAnchor(previousAnchor);
    const restoreFilingInputFocus = this.isFilingInputFocused;
    // Anchor navigation changes the Deck window, not the surrounding Desk or
    // viewed-card surfaces. Keeping those nodes mounted avoids a visible flash.
    await this.refreshDeckCardWindow();
    this.updateActiveUi();
    if (this.filingSession.isActive && !restoreFilingInputFocus) {
      this.contentEl.focus({ preventScroll: true });
    }
    return true;
  }

  private async showFocusedCardInDeck(path: string): Promise<void> {
    this.assignCardFocus(deckCardFocus(path));
    await this.jumpToPath(path);
    if (this.viewedCardSession.isViewing(path)) {
      this.viewedCard.focus();
    } else {
      this.contentEl.focus({ preventScroll: true });
      this.applyCardFocusClasses();
    }
  }

  private async deleteFocusedCard(file: TFile): Promise<void> {
    const focus = this.cardFocus;
    const filed = this.plugin.index.snapshot.filed;
    const deckIndex = this.plugin.index.filedIndexForPath(file.path);
    const nextDeckPath = deckIndex < 0
      ? this.deckViewport.anchorPath
      : filed[deckIndex + 1]?.path ?? filed[deckIndex - 1]?.path ?? null;
    const position = this.plugin.deskService.positionOf(file.path);
    const pile = position === null
      ? undefined
      : this.plugin.deskService.snapshot.piles[position.pileIndex];
    const nextDeskPath = position === null || pile === undefined
      ? null
      : pile.cards[position.cardIndex + 1]?.cardRef ??
        pile.cards[position.cardIndex - 1]?.cardRef ??
        null;

    if (!(await this.plugin.cards.delete(file))) {
      return;
    }
    if (focus?.path !== file.path) {
      return;
    }
    if (
      focus.surface !== "deck" &&
      nextDeskPath !== null &&
      position !== null
    ) {
      this.assignCardFocus(deskCardFocus(nextDeskPath, position.pileId));
    } else if (nextDeckPath !== null) {
      this.deckViewport.navigate(
        nextDeckPath,
        this.plugin.index.snapshot.filed,
      );
      this.assignCardFocus(deckCardFocus(nextDeckPath));
    } else {
      this.assignCardFocus(null);
    }
    this.applyCardFocusClasses();
  }

  private async renderDeck(focusFilingInput = true): Promise<void> {
    if (this.inlineEditor.deferRendering()) return;
    this.cardDrag.clear();
    const version = ++this.renderVersion;
    const deckVersion = ++this.deckRenderVersion;
    if (this.plugin.settings.allowCardScrolling) {
      this.rememberScrollPositions();
      this.viewedCard.rememberScroll();
    } else {
      this.cardScrollPositions.clear();
      const viewed = this.viewedCardSession.snapshot;
      if (viewed !== null) {
        this.viewedCardSession.setScrollTop(viewed.path, 0);
      }
    }
    this.deckFrames.cancel();
    if (this.positioningFrame !== null) {
      this.contentEl.win.cancelAnimationFrame(this.positioningFrame);
      this.positioningFrame = null;
    }
    this.positioningRetriesRemaining = 0;
    this.cancelRenderWindowRefresh();
    this.bookmarkEdgeTabs.clear();
    this.drawerTransition.reset();
    this.resetWheelGesture();
    this.unloadRenderComponents();
    this.cardFooters.clear();
    this.cardSignatures.clear();
    this.deskRenderer.clear();
    this.clearCardHeaderButtonControllers();
    this.viewedCard.clear();
    this.cardDimensions?.dispose();
    this.stageEl?.remove();
    this.stageEl = null;
    this.spaceEl = null;
    this.renderedCards = [];
    this.deckCardsEl = null;
    this.contentEl.dataset.deckOrientation = this.plugin.settings.deckOrientation;
    this.contentEl.dataset.deckStackModel = this.plugin.settings.deckStackModel;
    this.contentEl.dataset.mainCardSize = this.plugin.settings.mainCardSize;
    this.contentEl.dataset.deskCardSize = this.plugin.settings.deskCardSize;
    this.applyDeckPositionMode();

    const shell = this.ensureDeckShell();
    this.reconcileDeckMap();

    const stage = shell.createDiv({ cls: "slipbox-deck-stage" });
    this.stageEl = stage;
    const dimensions = this.cardDimensions?.snapshot ?? deckCardDimensions(this.plugin.settings.mainCardSize);
    this.cardDimensions = new CardDimensionsController(dimensions, {
      requestLayout: () => this.scheduleCardPositioning(),
      changed: () => {
        this.drawerTransition.reset();
        this.wheelController.reset();
      },
    });
    this.cardDimensions.mount(stage);
    this.attachBrowsingEvents(stage);
    const space = stage.createDiv({ cls: "slipbox-space" });
    this.spaceEl = space;
    this.applySpaceOffset();
    const deckCards = space.createDiv({ cls: "slipbox-deck-cards" });
    this.deckCardsEl = deckCards;
    this.setDeckInFront(this.deckInFront);
    this.deskRenderer.render(
      stage,
      space,
      this.filingSession.snapshot,
      this.viewedCardSession.snapshot?.path ?? null,
    );
    const filed = this.plugin.index.snapshot.filed;
    if (filed.length === 0) {
      this.renderEmptyDeck(deckCards);
    } else {
      const activeIndex = this.plugin.index.filedIndexForPath(
        this.deckViewport.anchorPath,
      );
      await this.renderCardWindow(deckCards, filed, activeIndex, deckVersion);
    }

    if (version !== this.renderVersion) {
      return;
    }

    await this.viewedCard.render(stage);
    if (version !== this.renderVersion) {
      return;
    }

    this.renderBookmarkEdgeTabs(stage);
    this.positionCards();
    this.updateDeckMapActiveUi();
    this.scheduleCardPositioning();
    this.cardFooters.scheduleLayout();
    this.viewedCard.footers.scheduleLayout();
    if (focusFilingInput) {
      this.focusFilingInput();
    }
  }

  private async refreshDeckCardWindow(): Promise<void> {
    if (this.inlineEditor.deferRendering()) return;
    const space = this.spaceEl;
    if (space === null || !space.isConnected) {
      await this.renderDeck(false);
      return;
    }

    const deckVersion = this.deckRenderVersion;
    this.rememberScrollPositions();
    const deckCards = this.deckCardsEl ?? space.createDiv({ cls: "slipbox-deck-cards" });
    this.deckCardsEl = deckCards;
    const filed = this.plugin.index.snapshot.filed;
    if (filed.length === 0) {
      this.renderEmptyDeck(deckCards);
    } else {
      const activeIndex = this.plugin.index.filedIndexForPath(
        this.deckViewport.anchorPath,
      );
      await this.renderCardWindow(deckCards, filed, activeIndex, deckVersion);
    }

    if (
      deckVersion !== this.deckRenderVersion ||
      this.deckCardsEl !== deckCards
    ) {
      return;
    }
    // New card managers already schedule their own measured layout. The fixed
    // card dimensions do not need another positioning/retry pass after Markdown.
    this.deckFrames.request(true);
  }

  private ensureDeckShell(): HTMLElement {
    const current = this.deckShellEl;
    if (current !== null && current.isConnected) {
      return current;
    }
    this.deckMapController?.dispose();
    this.contentEl.empty();
    const shell = this.contentEl.createDiv({ cls: "slipbox-deck-shell" });
    this.deckShellEl = shell;
    this.deckMapController = new DeckMapController(shell, {
      navigate: (path) => this.jumpToPath(path),
      runAfterEditing: (reason, action) => {
        void this.inlineEditor.runAfter(reason, action);
      },
      runAction: (action) => this.runAction(action),
    });
    this.shortcutController.renderStatus(shell);
    return shell;
  }

  private reconcileDeckMap(): void {
    const controller = this.deckMapController;
    if (!controller) return;
    const visible = deckMapIsVisible(
      this.deckMapVisibility,
      this.plugin.settings.showDeckMap,
      this.plugin.index.snapshot.filed.length,
    );
    controller.setVisible(visible);
    if (!visible) return;
    controller.reconcile(
      this.deckMapCards(),
      this.deckViewport.anchorPath,
      this.bookmarkedPaths(),
      this.deckViewport.snapshot.renderedWindow,
      this.plugin.settings.deckOrientation,
    );
  }

  private completePendingDeckCommand(
    completion: PendingDeckCommandCompletion,
  ): PendingDeckCommandCompletionResult {
    switch (completion.kind) {
      case "address":
        return this.completeAddressCommand(completion.initial);
      case "position":
        this.positionDeck(completion.mode);
        return { kind: "complete" };
      case "pile":
        return this.completePileCommand(completion.digits);
    }
  }

  private completeAddressCommand(
    initial: string,
  ): PendingDeckCommandCompletionResult {
    const filed = this.plugin.index.snapshot.filed;
    const targetIndex = findAddressInitialIndex(filed, initial);
    const target = targetIndex === null ? undefined : filed[targetIndex];
    if (target === undefined) {
      return {
        kind: "complete",
        feedback: `No filed card begins with “${initial}”.`,
      };
    }
    void this.jumpToPath(target.path);
    return { kind: "complete" };
  }

  private completePileCommand(
    digits: string,
  ): PendingDeckCommandCompletionResult {
    const ordinal = Number(digits);
    const pileCount = this.plugin.deskService.snapshot.piles.length;
    if (
      digits === "" ||
      !Number.isSafeInteger(ordinal) ||
      ordinal <= 0 ||
      ordinal > pileCount
    ) {
      return {
        kind: "continue",
        feedback: digits === ""
          ? "Enter a pile number before confirming."
          : pileCount === 0
            ? "There are no piles."
            : `Pile ${digits} does not exist.`,
      };
    }

    const card = this.focusedFiledCard;
    if (card === null) {
      return {
        kind: "complete",
        feedback: "There is no focused filed card.",
      };
    }
    const source = this.plugin.deskService.positionOf(card.path);
    const next = placeFiledCardInPileOrdinal(
      this.plugin.deskService.snapshot,
      card.path,
      ordinal,
    );
    if (next === this.plugin.deskService.snapshot) {
      return {
        kind: "complete",
        feedback: `The focused card is already in pile ${ordinal}.`,
      };
    }
    const targetPile = this.plugin.deskService.snapshot.piles[ordinal - 1];
    if (targetPile !== undefined) {
      this.assignCardFocus(deskCardFocus(card.path, targetPile.id));
    }
    void this.plugin.deskService.replace(next);
    return {
      kind: "complete",
      feedback: source === null
        ? `Put the focused card into pile ${ordinal}.`
        : `Moved the focused card to pile ${ordinal}.`,
    };
  }

  private deckMapCards(): readonly DeckMapCard[] {
    const deskPaths = new Set(this.plugin.deskService.snapshot.piles
      .flatMap((pile) => pile.cards.map((card) => card.cardRef)));
    const filed = this.plugin.index.snapshot.filed;
    return filed.map((card) => ({
      path: card.path,
      address: card.address,
      title: this.plugin.cards.displayTitle(card.file) ?? "",
      color: this.plugin.cards.color(card.file),
      onDesk: deskPaths.has(card.file.path),
    }));
  }

  private updateDeckMapBookmarks(bookmarkedPaths: Set<string>): void {
    this.deckMapController?.updateBookmarks(bookmarkedPaths);
  }

  private updateDeckMapSectionLabels(): void {
    this.deckMapController?.refreshLayout();
  }

  private updateDeckMapActiveUi(): void {
    this.deckMapController?.updateActive(
      this.deckViewport.anchorPath,
      this.deckViewport.snapshot.renderedWindow,
    );
  }

  private renderEmptyDeck(cardsContainer: HTMLElement): void {
    this.localBranchView.detach();
    const empty = cardsContainer.createDiv({ cls: "slipbox-deck-empty" });
    empty.createEl("h2", { text: "The filing box is empty" });
    empty.createEl("p", {
      text: "Create a new card, then file it with a manual address.",
    });
  }

  private async renderCardWindow(
    cardsContainer: HTMLElement,
    filed: readonly FiledCard[],
    activeIndex: number,
    deckVersion: number,
  ): Promise<void> {
    const geometry = this.deckMotionGeometry();
    const transition = this.drawerTransition.rendering(geometry.timestamp, VIEWPORT_CENTER_DURATION_MS);
    const indices = deckRenderedIndices(filed.length, geometry, transition);
    if (this.deckViewport.recordRenderedWindow(indices) === null) return;
    const wanted = new Set(indices.map((index) => filed[index]?.path));
    const transitioning = this.drawerTransition.active(geometry.timestamp, VIEWPORT_CENTER_DURATION_MS);
    this.renderedCards = this.renderedCards.filter((element) => {
      const path = element.dataset.path ?? "";
      if (wanted.has(path) || this.retainMountedCard(element, geometry, transitioning)) return true;
      this.renderComponents.get(path)?.unload();
      this.renderComponents.delete(path);
      this.cardFooters.removeCard(element);
      this.cardSignatures.removeCard(element);
      const controller = this.cardHeaderControllers.get(element);
      controller?.disconnect();
      this.cardHeaderControllers.delete(element);
      this.cardDrag.removeCard(element);
      clearCardTooltip(element);
      element.remove();
      return false;
    });
    this.drawerTransition.retain(new Set(this.renderedCards.map((card) => card.dataset.path ?? "")));
    const mounted = new Map(this.renderedCards.map((card) => [card.dataset.path, card]));
    const jobs: Promise<void>[] = [];

    for (const filedIndex of indices) {
      const card = filed[filedIndex];
      if (card === undefined) {
        continue;
      }

      const existing = mounted.get(card.path);
      if (existing !== undefined) {
        existing.dataset.index = String(filedIndex);
        existing.dataset.filedIndex = String(filedIndex);
        continue;
      }
      const cardEl = cardsContainer.createDiv({ cls: "slipbox-card" });
      cardEl.dataset.index = String(filedIndex);
      cardEl.dataset.filedIndex = String(filedIndex);
      cardEl.dataset.path = card.path;
      applyCardColor(cardEl, this.plugin.cards.color(card.file));
      cardEl.toggleClass("is-deck-anchor", filedIndex === activeIndex);
      this.deckInteractivity.set(cardEl, filedIndex === activeIndex);
      cardEl.toggleClass(
        "is-card-focused",
        this.cardFocus?.surface === "deck" && this.cardFocus.path === card.path,
      );
      cardEl.addEventListener("focusin", () => this.focusDeckCard(card.path));
      const isViewed = this.viewedCardSession.isViewing(card.path);
      cardEl.toggleClass("is-viewed-ghost", isViewed);
      const isBookmarked = this.plugin.bookmarks.at(card.path) !== undefined;
      cardEl.toggleClass("is-bookmarked", isBookmarked);
      const isOnDesk = this.plugin.deskService.contains(card.file.path);
      cardEl.toggleClass("is-on-desk", isOnDesk);
      cardEl.toggleClass("can-drag-to-desk", !isOnDesk);
      const displayTitle = this.plugin.cards.displayTitle(card.file);
      const title = displayTitle ?? card.file.basename;
      const cardLabel = `${card.address} · ${title}${
        isOnDesk ? "; pulled out into a working pile" : ""
      }`;
      setCardTooltip(cardEl, cardLabel, false);
      setCardStackOrder(
        cardEl,
        cardStackOrder(filedIndex, activeIndex, this.plugin.settings.deckStackModel),
      );
      this.renderedCards.push(cardEl);

      if (isViewed) {
        setCardTooltip(
          cardEl,
          `${card.address} · ${title}; viewed card placeholder. Activate to focus the viewed card.`,
          false,
        );
        cardEl.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          this.viewedCard.focus();
        });
        cardEl.addEventListener("contextmenu", (event) => {
          this.viewedCard.focus();
          this.showCardMenu(
            event,
            card.file,
            card.address,
            "viewed",
            this.viewedCardSession.snapshot?.returnTarget.surface ?? null,
          );
        });
        continue;
      }

      const frame = cardEl.createDiv({ cls: "slipbox-card-frame" });
      const addressRow = frame.createDiv({ cls: "slipbox-card-address-row" });
      // A card already on the Desk can only be dropped on a sidebar row.
      this.cardDrag.attach(addressRow, cardEl, card);
      const identity = addressRow.createDiv({ cls: "slipbox-card-header-identity" });
      this.cardSignatures.render(identity, {
        path: card.path,
        address: card.address,
        addressClass: "slipbox-card-address",
        interactive: filedIndex === activeIndex,
      });
      const headerTitle = cardHeaderTitle(
        displayTitle,
        this.plugin.settings.showTitleInDeck,
      );
      if (headerTitle !== null) {
        identity.createSpan({
          cls: "slipbox-card-header-title",
          text: headerTitle,
        });
      }
      const cardActions = addressRow.createDiv({ cls: "slipbox-card-actions" });
      const headerController = renderCardHeaderButtons({
        container: cardActions,
        context: {
          surface: "deck",
          viewedReturnSurface: null,
          filed: true,
          onDesk: isOnDesk,
          bookmarked: isBookmarked,
          canMoveLeft: false,
          canMoveRight: false,
        },
        settings: this.plugin.settings.cardHeaderButtons,
        buttonClass: "slipbox-card-toggle",
        showTooltips: this.plugin.settings.showTooltips,
        tooltipPlacement: "bottom",
        run: (action) => this.runCardAction(action, card.path, "deck"),
      });
      this.cardHeaderControllers.set(cardEl, headerController);

      const scroll = frame.createDiv({ cls: "slipbox-card-scroll markdown-rendered" });
      configureRenderedCardBody(
        scroll,
        this.plugin.settings.allowCardScrolling,
        this.cardScrollPositions.get(card.path) ?? 0,
      );
      if (shouldRenderAutomaticBacklinks(
        this.plugin.settings.showAutomaticBacklinks,
        true,
      )) {
        this.cardFooters.render(frame, {
          sourcePath: card.path,
          backlinks: this.plugin.index.backlinksForPath(card.path),
          interactive: filedIndex === activeIndex,
          activate: (backlink) => this.jumpToPath(backlink.path),
        });
      }
      jobs.push(this.renderMarkdownCard(card, scroll, deckVersion));
      cardEl.addEventListener("contextmenu", (event) => {
        const target = event.targetNode;
        if (
          target?.instanceOf(Element) !== true ||
          target.closest("a, button, input, textarea, select") !== null
        ) {
          return;
        }
        this.focusDeckCard(card.path);
        this.showCardMenu(
          event,
          card.file,
          card.address,
          "deck",
        );
      });

      this.attachDeckCardSelection(cardEl, card.path);
    }

    this.updateActiveUi(geometry);
    this.positionCards(geometry);

    await Promise.all(jobs);
  }

  private attachDeckCardSelection(cardEl: HTMLElement, path: string): void {
    cardEl.addEventListener("click", (event) => {
      if (this.cardDrag.suppressesClick(event.win.performance.now())) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      const target = event.targetNode;
      if (target?.instanceOf(HTMLElement) !== true) return;
      if (this.plugin.settings.deckStackModel === "drawer") {
        if (event.defaultPrevented || event.button !== 0 || event.detail > 1 ||
            event.metaKey || event.ctrlKey || event.altKey || event.shiftKey ||
            target.closest("a, button, input, textarea, select, [contenteditable], [role='button']") !== null) return;
        // The first ordinary click selects immediately; subsequent clicks retain
        // native double-click semantics and never restart the reading return.
        event.stopPropagation();
        void this.inlineEditor.runAfter("select-card", async () => {
          if (await this.navigateToPath(path, true) && this.deckViewport.anchorPath === path) {
            this.setCardFocus(deckCardFocus(path));
          }
        });
        return;
      }
      if (path === this.deckViewport.anchorPath) {
        this.setCardFocus(deckCardFocus(path));
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      void this.inlineEditor.runAfter("select-card", () => this.focusDeckCard(path));
    });
  }

  private async beginFilingViewedCard(file: TFile): Promise<void> {
    await this.inlineEditor.runAfter("viewed-file-card", async () => {
      await this.startFiling(file, "viewed");
    });
  }

  private clearCardHeaderButtonControllers(): void {
    for (const controller of this.cardHeaderControllers.values()) {
      controller.disconnect();
    }
    this.cardHeaderControllers.clear();
  }

  private async renderMarkdownCard(
    card: FiledCard,
    target: HTMLElement,
    deckVersion: number,
  ): Promise<void> {
    this.renderComponents.get(card.path)?.unload();
    const component = new Component();
    component.load();
    this.renderComponents.set(card.path, component);
    try {
      const body = await this.plugin.index.readBody(card.file);
      if (
        deckVersion !== this.deckRenderVersion ||
        this.renderComponents.get(card.path) !== component
      ) {
        return;
      }
      await MarkdownRenderer.render(
        this.app,
        body,
        target,
        card.file.path,
        component,
      );
      this.links.outline(target, card.file);
      this.links.attach(target, card.file.path, "rendered-link");
      configureRenderedCardBody(
        target,
        this.plugin.settings.allowCardScrolling,
        this.cardScrollPositions.get(card.path) ?? 0,
      );
    } catch (error) {
      target.createEl("p", {
        cls: "slipbox-render-error",
        text: `Could not render this card: ${errorMessage(error)}`,
      });
    }
  }

  private async toggleCardBookmark(path: string): Promise<void> {
    await this.plugin.bookmarks.toggle(path);
  }

  private previewLink(event: MouseEvent, target: HTMLElement | SVGElement, linktext: string, sourcePath: string): void {
    this.app.workspace.trigger("hover-link", {
      event, source: DECK_VIEW_TYPE, hoverParent: this.leaf,
      targetEl: target as HTMLElement, linktext, sourcePath,
    });
  }

  private refreshBranchLinkOutlines(): void {
    this.contentEl.querySelectorAll<HTMLElement>(".slipbox-card[data-path]")
      .forEach((card) => {
        const path = card.dataset.path;
        const target = card.querySelector<HTMLElement>(".slipbox-card-scroll");
        if (path === undefined || target === null) {
          return;
        }
        const file = this.plugin.index.fileAtPath(path);
        if (file instanceof TFile) {
          this.links.outline(target, file);
        } else {
          applyRenderedBranchLinkOutlines(target, {
            enabled: false,
            links: [],
          });
        }
      });
  }

  private updateFilingInput(value: string): void {
    if (!this.filingSession.updateInput(value)) {
      return;
    }
    const filing = this.filingSession.snapshot;
    if (filing !== null) {
      this.updateRenderedFilingState(filing);
    }
  }

  private async previewFilingPlacement(): Promise<void> {
    this.contentEl.focus({ preventScroll: true });
    const preview = this.filingSession.snapshot?.preview ?? null;
    if (preview === null) {
      return;
    }
    const targetPath = filingPreviewFocusPath(preview);
    if (targetPath === null) {
      return;
    }
    this.assignCardFocus(deckCardFocus(targetPath));
    await this.jumpToPath(targetPath);
    this.contentEl.focus({ preventScroll: true });
  }

  private restoreFilingSourceFocus(): void {
    const filing = this.filingSession.snapshot;
    if (filing === null) {
      return;
    }
    const path = filing.sourcePath;
    const position = this.plugin.deskService.positionOf(path);
    if (
      filing.sourceSurface === "viewed" &&
      this.viewedCardSession.isViewing(path)
    ) {
      this.setCardFocus(viewedCardFocus(path, position?.pileId));
    } else if (position !== null) {
      this.setCardFocus(deskCardFocus(path, position.pileId));
    }
  }

  private async confirmFiling(): Promise<void> {
    const request = this.filingSession.beginConfirmation();
    if (request === null) {
      const filing = this.filingSession.snapshot;
      if (filing !== null) {
        this.updateRenderedFilingState(filing);
      }
      return;
    }
    const restoreFilingInputFocus = this.isFilingInputFocused;
    const pending = this.filingSession.snapshot;
    if (pending !== null) {
      this.updateRenderedFilingState(pending);
    }
    try {
      const result = await this.plugin.filingService.file(
        request.file,
        request.preview,
      );
      if (result.status !== "filed") {
        // Keep confirmation locked until the shared index reflects the change.
        await this.plugin.indexRuntime.refresh({
          afterReconcile: () => this.filingSession.finishConfirmation(),
        });
        if (restoreFilingInputFocus) {
          this.focusFilingInput();
        }
        if (result.status === "preview-changed" && this.filingSession.canConfirm) {
          new Notice("The Deck changed. Review the updated position and confirm again.");
        }
        return;
      }
      this.filingSession.complete();
      if (
        request.sourceSurface === "viewed" &&
        this.viewedCardSession.remove(request.file.path) !== null
      ) {
        this.viewedCard.clear();
      }
      await this.plugin.indexRuntime.refresh({
        reason: "index",
        afterReconcile: (snapshot) => {
          const filed = snapshot.lookups.byPath.get(request.file.path);
          if (filed !== undefined) {
            this.deckViewport.navigate(filed.path, snapshot.filed);
            this.assignCardFocus(deckCardFocus(filed.path));
          }
        },
      });
    } finally {
      this.filingSession.finishConfirmation();
      const filing = this.filingSession.snapshot;
      if (filing !== null) {
        this.updateRenderedFilingState(filing);
      }
    }
  }

  private renderBookmarkEdgeTabs(
    stage: HTMLElement,
    bookmarkedPaths = this.bookmarkedPaths(),
    geometry = this.deckGeometry(),
  ): void {
    const bookmarkIndices = [...bookmarkedPaths].flatMap((path) => {
      const index = this.plugin.index.filedIndexForPath(path);
      return index < 0 ? [] : [index];
    });
    const targets = geometry.anchorIndex < 0
      ? { before: null, after: null }
      : bookmarkEdgeTargets(bookmarkIndices, geometry);
    const filed = this.plugin.index.snapshot.filed;
    const descriptors: DeckBookmarkTab[] = [];
    for (const direction of ["before", "after"] as const) {
      const index = targets[direction];
      const card = index === null ? undefined : filed[index];
      if (card !== undefined) descriptors.push({
        direction, path: card.path, address: card.address,
        vertical: geometry.orientation === "vertical",
        showTooltips: this.plugin.settings.showTooltips,
      });
    }
    this.bookmarkEdgeTabs.reconcile(stage, descriptors, (target) => {
      const { direction, vertical, address, path, showTooltips } = target;
      const tab = stage.createEl("button", {
        cls: `slipbox-bookmark-edge-tab is-${direction}`,
        text: `${direction === "before" ? (vertical ? "▲" : "◀") : (vertical ? "▼" : "▶")} ${address}`,
        attr: { type: "button" },
      });
      setCardTooltip(tab, `Jump to bookmark ${address}`, showTooltips, { placement: "top", delay: 250 });
      tab.addEventListener("click", () => {
        void this.inlineEditor.runAfter("bookmark-edge-jump", () => this.jumpToPath(path));
      });
      return tab;
    });
  }

  private attachBrowsingEvents(stage: HTMLElement): void {
    const reducedMotion = this.contentEl.win.matchMedia("(prefers-reduced-motion: reduce)");
    stage.addEventListener(
      "wheel",
      (event) => {
        const result = this.wheelController.route(event, {
          orientation: this.plugin.settings.deckOrientation,
          policy: this.plugin.settings.wheelOverCardBody,
          allowCardScrolling: this.plugin.settings.allowCardScrolling,
          anchor: this.renderedCards.find((card) => card.dataset.path === this.deckViewport.anchorPath) ?? null,
          editor: this.inlineEditor.textarea,
          paneExtent: event.deltaMode === 2
            ? deckAxis(this.plugin.settings.deckOrientation).extent(stage.clientWidth, stage.clientHeight)
            : 0,
          now: this.contentEl.win.performance.now(),
        });
        if (!result.consume) return;
        event.preventDefault();
        if (this.wheelGestureTimer !== null) this.contentEl.win.clearTimeout(this.wheelGestureTimer);
        this.wheelGestureTimer = this.contentEl.win.setTimeout(() => {
          this.resetWheelGesture();
          if (this.drawerTransition.followingWheel) this.beginDrawerTransition();
          this.queueRenderWindowRefresh();
        }, DECK_WHEEL_GESTURE_IDLE_MS);
        if (result.delta === 0) return;
        void this.inlineEditor.runAfter("deck-wheel", () => this.moveViewportByPixels(result.delta, reducedMotion.matches));
      },
      { passive: false },
    );

    stage.addEventListener("pointerdown", (event) => {
      if (!shouldBeginDeckPan(event, stage)) {
        return;
      }
      if (this.deskRenderer.beginCoveredDeskDrag(event)) {
        return;
      }
      const begin = (): void => {
        if ((event.buttons & 1) === 0) {
          return;
        }
        event.preventDefault();
        this.cancelViewportCentering();
        this.cancelSpaceRecentering();
        this.pointerLastX = event.clientX;
        this.pointerLastY = event.clientY;
        stage.setPointerCapture(event.pointerId);
        stage.addClass("is-dragging");
        this.contentEl.focus({ preventScroll: true });
      };
      if (!this.inlineEditor.isEditing) {
        begin();
      } else {
        event.preventDefault();
        void this.inlineEditor.runAfter("background-drag", begin);
      }
    });
    stage.addEventListener("pointermove", (event) => {
      if (this.pointerLastX === null || this.pointerLastY === null) {
        return;
      }
      const movementX = event.clientX - this.pointerLastX;
      const movementY = event.clientY - this.pointerLastY;
      this.pointerLastX = event.clientX;
      this.pointerLastY = event.clientY;
      this.spaceOffsetX += movementX;
      this.spaceOffsetY += movementY;
      this.applySpaceOffset();
    });
    const finishPointer = (event: PointerEvent): void => {
      if (this.pointerLastX === null) {
        return;
      }
      this.pointerLastX = null;
      this.pointerLastY = null;
      stage.removeClass("is-dragging");
      if (stage.hasPointerCapture(event.pointerId)) {
        stage.releasePointerCapture(event.pointerId);
      }
      this.renderBookmarkEdgeTabs(stage);
      this.queueRenderWindowRefresh();
    };
    stage.addEventListener("pointerup", finishPointer);
    stage.addEventListener("pointercancel", finishPointer);
  }

  private applySpaceOffset(): void {
    if (this.spaceEl === null) {
      return;
    }
    this.spaceEl.style.transform =
      `translate(${this.spaceOffsetX}px, ${this.spaceOffsetY}px)`;
    this.queueRenderWindowRefresh();
  }

  private recenterSpace(axes: DeckPositionAxes): void {
    this.moveSpaceTo(
      axes.x ? 0 : this.spaceOffsetX,
      axes.y ? 0 : this.spaceOffsetY,
    );
  }

  private moveSpaceTo(x: number, y: number): void {
    const space = this.spaceEl;
    const shouldAnimate =
      space !== null &&
      !space.win.matchMedia("(prefers-reduced-motion: reduce)").matches &&
      (this.spaceOffsetX !== x || this.spaceOffsetY !== y);
    this.cancelSpaceRecentering();
    if (shouldAnimate) {
      space.addClass("is-recentering");
    }
    this.spaceOffsetX = x;
    this.spaceOffsetY = y;
    this.applySpaceOffset();
    if (!shouldAnimate) {
      return;
    }
    this.spaceRecenteringTimer = space.win.setTimeout(() => {
      space.removeClass("is-recentering");
      this.spaceRecenteringTimer = null;
    }, SPACE_RECENTER_DURATION_MS);
  }

  private cancelSpaceRecentering(): void {
    this.drawerTransition.cancelPan();
    if (this.spaceRecenteringTimer !== null) {
      (this.spaceEl?.win ?? this.contentEl.win).clearTimeout(
        this.spaceRecenteringTimer,
      );
      this.spaceRecenteringTimer = null;
    }
    this.spaceEl?.removeClass("is-recentering");
  }

  private moveViewportByPixels(deltaPixels: number, reducedMotion = false): void {
    this.cancelViewportCentering();
    this.drawerTransition.cancelPan();
    if (this.deckViewport.anchorPath === null) {
      return;
    }

    const step = this.cardStep();
    if (step <= 0) {
      return;
    }
    const cards = this.plugin.index.snapshot.filed;
    const previousPosition = this.deckViewport.position(cards);
    const nextPosition = previousPosition + deltaPixels / step;
    const drawer = this.plugin.settings.deckStackModel === "drawer";
    if (drawer && reducedMotion && this.drawerTransition.followingWheel) this.drawerTransition.reset();
    if (drawer && !reducedMotion && this.wheelGestureTimer !== null && !this.drawerTransition.followingWheel) {
      this.drawerTransition.startWheel(previousPosition,
        this.plugin.index.filedIndexForPath(this.deckViewport.anchorPath));
    }
    const previousAnchor = this.deckViewport.anchorPath;
    const changed = this.deckViewport.panTo(nextPosition, cards);
    if (drawer) {
      this.drawerTransition.scrollBy(
        (this.deckViewport.position(cards) - previousPosition) * step,
      );
    }
    this.followViewportAnchor(previousAnchor);
    this.deckFrames.request(changed);
  }

  private moveBy(delta: number): void {
    const previousAnchor = this.deckViewport.anchorPath;
    const cards = this.plugin.index.snapshot.filed;
    if (!this.deckViewport.moveBy(delta, cards)) {
      return;
    }
    this.beginDrawerTransition();
    this.followViewportAnchor(previousAnchor);
    const targetIndex = this.plugin.index.filedIndexForPath(
      this.deckViewport.anchorPath,
    );
    if (targetIndex < 0) {
      return;
    }
    this.centerViewportOnActive(targetIndex, true);
  }

  private positionDeck(mode: DeckPositionTarget): void {
    this.deckViewport.setPositionMode(mode);
    this.applyDeckPositionMode();
    const axes = deckPositionAxes(mode);
    this.recenterSpace(axes);
    const alongSequence = this.plugin.settings.deckOrientation === "horizontal" ? axes.x : axes.y;
    if (!alongSequence) {
      this.positionCards();
      if (this.stageEl !== null) this.renderBookmarkEdgeTabs(this.stageEl);
      this.queueRenderWindowRefresh();
      return;
    }
    const anchorPath = this.deckViewport.anchorPath;
    if (anchorPath === null) {
      new Notice("There is no Deck anchor to position.");
      return;
    }
    const activeIndex = this.plugin.index.filedIndexForPath(anchorPath);
    if (activeIndex < 0) {
      return;
    }
    this.centerViewportOnActive(activeIndex, false);
  }

  private deckVerticalPositionMode(): DeckPositionMode {
    return resolvedDeckVerticalPosition(
      this.plugin.settings.deckOrientation, this.plugin.settings.deckStackModel,
      this.deckViewport.positionModeOverride, this.plugin.startupDeckPositionMode,
    );
  }

  private applyDeckPositionMode(): void {
    const mode = this.deckVerticalPositionMode();
    this.contentEl.toggleClass("is-deck-centered-position", mode === "centered");
    this.contentEl.toggleClass("is-deck-top-position", mode === "top");
  }

  private centerViewportOnActive(
    activeIndex: number,
    smoothly: boolean,
  ): void {
    const targetPosition = activeIndex;
    const cards = this.plugin.index.snapshot.filed;
    if (this.plugin.settings.deckStackModel === "drawer") {
      this.deckViewport.placeAt(targetPosition, cards);
      this.positionCards();
      this.updateActiveUi();
      this.queueRenderWindowRefresh();
      return;
    }
    const startPosition = this.deckViewport.position(cards);
    this.cancelViewportCentering();

    const ownerWindow = this.contentEl.win;
    const reducedMotion = ownerWindow.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    if (
      !smoothly ||
      reducedMotion ||
      Math.abs(targetPosition - startPosition) < 0.001
    ) {
      this.deckViewport.placeAt(targetPosition, cards);
      this.positionCards();
      this.updateActiveUi();
      this.queueRenderWindowRefresh();
      return;
    }

    const activePath = this.deckViewport.anchorPath;
    const startedAt = ownerWindow.performance.now();
    this.positionCards();
    this.updateActiveUi();
    this.queueRenderWindowRefresh();

    const advance = (timestamp: number): void => {
      if (
        this.deckViewport.anchorPath !== activePath ||
        this.plugin.index.filedIndexForPath(activePath) !== activeIndex
      ) {
        this.viewportCenteringFrame = null;
        return;
      }

      const progress = Math.min(
        1,
        Math.max(0, (timestamp - startedAt) / VIEWPORT_CENTER_DURATION_MS),
      );
      const easedProgress = 1 - (1 - progress) ** 3;
      const viewportPosition =
        startPosition + (targetPosition - startPosition) * easedProgress;
      this.deckViewport.placeAt(viewportPosition, cards);
      this.positionCards();
      this.queueRenderWindowRefresh();

      if (progress < 1) {
        this.viewportCenteringFrame = ownerWindow.requestAnimationFrame(advance);
        return;
      }

      this.viewportCenteringFrame = null;
      this.deckViewport.placeAt(targetPosition, cards);
      this.positionCards();
      if (this.stageEl !== null) {
        this.renderBookmarkEdgeTabs(this.stageEl);
      }
    };

    this.viewportCenteringFrame = ownerWindow.requestAnimationFrame(advance);
  }

  private cancelViewportCentering(): void {
    if (this.viewportCenteringFrame !== null) {
      this.contentEl.win.cancelAnimationFrame(this.viewportCenteringFrame);
      this.viewportCenteringFrame = null;
    }
  }

  private goToDeckBoundary(boundary: "start" | "end"): void {
    const filed = this.plugin.index.snapshot.filed;
    const target = boundary === "start" ? filed[0] : filed[filed.length - 1];
    if (target === undefined) {
      new Notice("There are no filed cards.");
      return;
    }
    void this.goToPath(target.path);
  }

  private selectCardWithoutMoving(path: string): void {
    if (this.plugin.settings.deckStackModel === "drawer") {
      if (path !== this.deckViewport.anchorPath) void this.navigateToPath(path);
      return;
    }
    this.cancelViewportCentering();
    const previousAnchor = this.deckViewport.anchorPath;
    if (!this.deckViewport.selectWithoutMoving(
      path,
      this.plugin.index.snapshot.filed,
    )) {
      return;
    }
    this.followViewportAnchor(previousAnchor);
    this.positionCards();
    this.updateActiveUi();
  }

  private positionCards(geometry = this.deckMotionGeometry()): boolean {
    const anchorPath = this.deckViewport.anchorPath;
    const activeIndex = this.plugin.index.filedIndexForPath(anchorPath);
    if (
      this.renderedCards.length === 0 ||
      activeIndex < 0
    ) {
      return this.updatePileAnchorFromDeck(geometry);
    }

    const axis = deckAxis(geometry.orientation);
    const step = axis.extent(geometry.cardWidth, geometry.cardHeight) * geometry.spread;
    if (step <= 0) {
      return false;
    }
    const centre = `${geometry.anchorCenterY}px`;
    const centreX = `${geometry.anchorCenterX}px`;
    // Deck cards keep the same origin when a Desk drag reparents them into space.
    const style = this.spaceEl?.style;
    if (style?.getPropertyValue("--slipbox-deck-center") !== centre) {
      style?.setProperty("--slipbox-deck-center", centre);
    }
    if (style?.getPropertyValue("--slipbox-deck-center-x") !== centreX) {
      style?.setProperty("--slipbox-deck-center-x", centreX);
    }
    const now = geometry.timestamp;

    for (const card of this.renderedCards) {
      const index = Number(card.dataset.index ?? "-1");
      const target = cardMotionStyle({ ...geometry, cardIndex: index });
      const motion = this.plugin.settings.deckStackModel === "drawer"
        ? this.drawerTransition.pose(card.dataset.path ?? "", target,
          now, VIEWPORT_CENTER_DURATION_MS, index)
        : target;
      const { x, y } = axis.screen(motion.along, motion.across);
      card.style.transform =
        `translate(-50%, -50%) translate(${x}px, ${y}px) rotate(${motion.rotation}deg) scale(${motion.scale})`;
      setCardMotionOpacity(card, motion.opacity);
    }
    this.localBranchView.updatePosition();
    return this.updatePileAnchorFromDeck(geometry);
  }

  private updateCardHeaderPlacement(card: HTMLElement, index: number, anchorIndex: number): void {
    const settings = this.plugin.settings;
    card.toggleClass("has-bottom-header",
      settings.fanHeadersAtBottom &&
      settings.deckOrientation === "vertical" &&
      settings.deckStackModel === "fan" &&
      index > anchorIndex,
    );
  }

  private updatePileAnchorFromDeck(geometry = this.deckGeometry()): boolean {
    // Only the automatic-placement guide follows the Deck; stored piles stay put.
    if (this.plugin.settings.deckOrientation === "vertical") return this.deskRenderer.positionPiles();
    const space = this.spaceEl;
    const anchorPath = this.deckViewport.anchorPath;
    const activeCard = anchorPath === null
      ? null
      : this.renderedCards.find(
        (card) => card.dataset.path === anchorPath,
      ) ?? null;
    const deckFootprint = activeCard ?? this.deckCardsEl?.querySelector<HTMLElement>(
      ".slipbox-deck-empty",
    ) ?? null;
    if (space === null || deckFootprint === null) {
      return this.deskRenderer.positionPiles(false);
    }
    const deckTop = deckTopForPileAnchor(
      activeCard === null ? deckFootprint.offsetTop : geometry.anchorCenterY,
      activeCard === null ? deckFootprint.offsetHeight : geometry.cardHeight,
    );
    if (deckTop === null) {
      return false;
    }
    const top = `${deckTop}px`;
    if (space.style.getPropertyValue("--slipbox-deck-top") !== top) {
      space.style.setProperty("--slipbox-deck-top", top);
    }
    return this.deskRenderer.positionPiles();
  }

  private observeDeckSize(): void {
    this.resizeObserver?.disconnect();
    const ownerWindow = this.contentEl.ownerDocument.defaultView;
    const Observer = getResizeObserver(ownerWindow);
    if (Observer === null) {
      this.resizeObserver = null;
      return;
    }
    const resizeObserver = new Observer(() => {
      this.cardDimensions?.invalidate();
      this.scheduleCardPositioning();
      this.updateDeckMapSectionLabels();
    });
    this.resizeObserver = resizeObserver;
    resizeObserver.observe(this.contentEl);
  }

  private scheduleCardPositioning(
    retries = LAYOUT_MEASUREMENT_RETRIES,
  ): void {
    this.positioningRetriesRemaining = Math.max(
      this.positioningRetriesRemaining,
      retries,
    );
    if (this.positioningFrame !== null) {
      return;
    }
    this.positioningFrame = this.contentEl.win.requestAnimationFrame(() => {
      this.flushScheduledCardPositioning();
    });
  }

  private flushScheduledCardPositioning(): void {
    this.positioningFrame = null;
    this.cardDimensions?.flush();
    this.queueRenderWindowRefresh();
    const positioned = this.positionCards();
    if (positioned) {
      this.positioningRetriesRemaining = 0;
      this.cardFooters.scheduleLayout();
      if (this.stageEl !== null) {
        this.renderBookmarkEdgeTabs(this.stageEl);
      }
      this.showPendingPile();
      return;
    }

    if (
      this.contentEl.offsetWidth > 0 &&
      this.positioningRetriesRemaining > 0
    ) {
      this.positioningRetriesRemaining -= 1;
      this.positioningFrame = this.contentEl.win.requestAnimationFrame(() => {
        this.flushScheduledCardPositioning();
      });
      return;
    }
    this.positioningRetriesRemaining = 0;
  }

  private updateActiveUi(geometry = this.deckGeometry()): void {
    const activeIndex = this.plugin.index.filedIndexForPath(
      this.deckViewport.anchorPath,
    );
    if (activeIndex < 0) {
      this.localBranchView.detach();
      return;
    }
    this.syncLocalBranchViewOwner();

    for (const card of this.renderedCards) {
      const filedIndex = Number(card.dataset.filedIndex ?? "-1");
      const active = filedIndex === activeIndex;
      const changed = this.deckInteractivity.get(card) !== active;
      this.deckInteractivity.set(card, active);
      card.toggleClass("is-deck-anchor", active);
      this.updateCardHeaderPlacement(card, filedIndex, activeIndex);
      setCardStackOrder(card, cardStackOrder(filedIndex, activeIndex, this.plugin.settings.deckStackModel));
      if (changed) {
        this.cardFooters.setInteractive(card, active);
        this.cardSignatures.setInteractive(card, active);
      }
    }
    if (this.stageEl !== null) {
      this.renderBookmarkEdgeTabs(this.stageEl, this.bookmarkedPaths(), geometry);
    }
    this.updateDeckMapActiveUi();
    this.applyCardFocusClasses();
  }

  private syncLocalBranchViewOwner(): void {
    const activePath = this.deckViewport.anchorPath;
    const owner = activePath === null
      ? undefined
      : this.renderedCards.find((card) =>
        card.dataset.path === activePath && !card.hasClass("is-viewed-ghost")
      );
    const stage = this.stageEl;
    const space = this.spaceEl;
    if (activePath === null || owner === undefined || stage === null || space === null) {
      this.localBranchView.detach();
      return;
    }
    this.localBranchView.attach(owner, activePath, stage, space);
  }

  private bookmarkedPaths(): Set<string> {
    return new Set(
      this.plugin.bookmarks.items.flatMap((bookmark) =>
        "path" in bookmark ? [bookmark.path] : []
      ),
    );
  }

  private bookmarkIndices(): number[] {
    return [...this.bookmarkedPaths()].flatMap((path) => {
      const index = this.plugin.index.filedIndexForPath(path);
      return index < 0 ? [] : [index];
    });
  }

  private updateBookmarkUi(bookmarkedPaths = this.bookmarkedPaths()): void {
    for (const cardEl of this.renderedCards) {
      const path = cardEl.dataset.path;
      if (path === undefined) {
        continue;
      }
      const isBookmarked = bookmarkedPaths.has(path);
      cardEl.toggleClass("is-bookmarked", isBookmarked);
      const toggle = cardEl.querySelector<HTMLButtonElement>(
        '.slipbox-card-header-action[data-slipbox-action="toggle-bookmark"]',
      );
      if (toggle === null) {
        continue;
      }
      const action = isBookmarked ? "Remove bookmark" : "Add bookmark";
      toggle.toggleClass("is-pressed", isBookmarked);
      toggle.setAttr("aria-pressed", String(isBookmarked));
      setCardTooltip(
        toggle,
        action,
        this.plugin.settings.showTooltips,
        { placement: "bottom", delay: 250 },
      );
    }

    if (this.stageEl !== null) {
      this.renderBookmarkEdgeTabs(this.stageEl, bookmarkedPaths);
    }
    this.updateDeckMapBookmarks(bookmarkedPaths);
  }

  private queueRenderWindowRefresh(geometry = this.deckGeometry()): void {
    if (this.inlineEditor.deferRendering()) return;
    if (this.renderRefreshPending) {
      return;
    }
    const transition = this.drawerTransition.rendering(geometry.timestamp, VIEWPORT_CENTER_DURATION_MS);
    const indices = deckRenderedIndices(this.plugin.index.snapshot.filed.length, geometry, transition);
    const desired = deckRenderWindow(indices);
    const previous = this.deckViewport.snapshot.renderedWindow;
    const wanted = new Set(indices);
    const transitioning = this.drawerTransition.active(geometry.timestamp, VIEWPORT_CENTER_DURATION_MS);
    const hasSurplus = this.renderedCards.some((card) =>
      !wanted.has(Number(card.dataset.index)) && !this.retainMountedCard(card, geometry, transitioning));
    const mounted = new Set(this.renderedCards.map((card) => Number(card.dataset.index)));
    const hasMissing = [...wanted].some((index) => !mounted.has(index));
    if (desired?.start === previous?.start && desired?.end === previous?.end && !hasSurplus && !hasMissing) return;

    if (this.renderRefreshRunning) {
      this.renderRefreshQueued = true;
      return;
    }

    this.renderRefreshPending = true;
    const stage = this.stageEl;
    const version = this.deckRenderVersion;
    this.renderRefreshFrame = this.contentEl.win.requestAnimationFrame(() => {
      this.renderRefreshFrame = null;
      this.renderRefreshPending = false;
      if (stage !== null && this.stageEl === stage && version === this.deckRenderVersion) {
        this.renderRefreshRunning = true;
        void this.refreshDeckCardWindow().finally(() => {
          this.renderRefreshRunning = false;
          if (this.renderRefreshQueued) {
            this.renderRefreshQueued = false;
            this.queueRenderWindowRefresh();
          }
        });
      }
    });
  }

  private deckMotionGeometry(): DeckViewGeometry {
    const timestamp = this.contentEl.win.performance.now();
    this.advanceDrawerPan(timestamp);
    return this.deckGeometry(timestamp);
  }

  private deckGeometry(timestamp = this.contentEl.win.performance.now()): DeckViewGeometry {
    const settings = this.plugin.settings;
    const { width, height } = this.cardDimensions?.snapshot ?? deckCardDimensions(settings.mainCardSize);
    const axis = deckAxis(settings.deckOrientation);
    const stage = this.stageEl;
    const stageWidth = stage?.clientWidth ?? 0;
    const stageHeight = stage?.clientHeight ?? 0;
    const mode = this.deckVerticalPositionMode();
    const anchorCenterY = deckAnchorCenterY(stageHeight, height, settings.deckOrientation, mode);
    const horizontalMode = this.deckViewport.horizontalPositionModeOverride ?? "centered";
    const anchorCenterX = deckAnchorCenterX(stageWidth, width, settings.deckOrientation, horizontalMode);
    const anchorIndex = this.plugin.index.filedIndexForPath(this.deckViewport.anchorPath);
    const viewportPosition = this.deckViewport.position(this.plugin.index.snapshot.filed);
    return {
      cardWidth: width, cardHeight: height, anchorIndex, viewportPosition,
      gapPosition: this.drawerTransition.gapPosition(viewportPosition, anchorIndex),
      spread: settings.cardSpread, model: settings.deckStackModel,
      orientation: settings.deckOrientation, splay: settings.cardSplay,
      fadeStrength: settings.cardFadeStrength,
      paneExtent: axis.extent(stageWidth, stageHeight),
      anchorCenterX, anchorCenterY, timestamp,
      anchorCoordinate: axis.point(anchorCenterX, anchorCenterY),
      panOffset: axis.point(this.spaceOffsetX, this.spaceOffsetY),
    };
  }

  private resetWheelGesture(): void {
    this.wheelController.reset();
    if (this.wheelGestureTimer !== null) this.contentEl.win.clearTimeout(this.wheelGestureTimer);
    this.wheelGestureTimer = null;
  }

  private retainMountedCard(card: HTMLElement, geometry: DeckGeometry, transitioning: boolean): boolean {
    if (card.hasClass("is-dragging-to-desk") || this.wheelController.retainsCard(card)) return true;
    if (!transitioning) return false;
    const displayed = this.drawerTransition.displayedPose(card.dataset.path ?? "");
    const pan = this.drawerTransition.panTarget;
    const targetPan = pan === null ? geometry.panOffset : deckAxis(geometry.orientation).point(pan.x, pan.y);
    return displayed !== undefined && deckTransitionIntersects(
      geometry, displayed, cardMotionStyle({ ...geometry, cardIndex: Number(card.dataset.index) }), targetPan,
    );
  }

  private cardStep(): number {
    const settings = this.plugin.settings;
    const { width, height } = this.cardDimensions?.snapshot ?? deckCardDimensions(settings.mainCardSize);
    return deckAxis(settings.deckOrientation).extent(width, height) * settings.cardSpread;
  }

  private beginDrawerTransition(): void {
    if (this.plugin.settings.deckStackModel !== "drawer") return;
    const win = this.contentEl.win;
    if (win.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      this.drawerTransition.reset();
      return;
    }
    this.drawerTransition.begin(win.performance.now());
    this.deckFrames.request();
  }

  private beginDrawerReadingReturn(): void {
    const win = this.contentEl.win;
    // Preserve an in-flight perpendicular positioning command's destination.
    const to = this.drawerTransition.panTarget ?? { x: this.spaceOffsetX, y: this.spaceOffsetY };
    const space = this.spaceEl;
    if (space !== null && this.spaceRecenteringTimer !== null) {
      const matrix = new DOMMatrixReadOnly(win.getComputedStyle(space).transform);
      this.spaceOffsetX = matrix.m41;
      this.spaceOffsetY = matrix.m42;
    }
    this.cancelSpaceRecentering();
    const geometry = this.deckGeometry();
    const motion: DeckSelectionMotion = {
      from: { x: this.spaceOffsetX, y: this.spaceOffsetY },
      to: this.plugin.settings.deckOrientation === "vertical" ? { x: to.x, y: 0 } : { x: 0, y: to.y },
      geometry,
    };
    if (win.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      this.drawerTransition.reset();
      this.spaceOffsetX = motion.to.x;
      this.spaceOffsetY = motion.to.y;
      this.applySpaceOffset();
      return;
    }
    this.drawerTransition.begin(geometry.timestamp, motion);
    this.applySpaceOffset();
    this.deckFrames.request();
  }

  private advanceDrawerPan(now: number): void {
    const transition = this.drawerTransition;
    if (transition.panTarget === null && !transition.active(now, VIEWPORT_CENTER_DURATION_MS)) return;
    const reduced = this.contentEl.win.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const pan = reduced ? transition.panTarget : transition.pan(now, VIEWPORT_CENTER_DURATION_MS);
    if (reduced) transition.reset();
    if (pan === null) return;
    this.spaceOffsetX = pan.x;
    this.spaceOffsetY = pan.y;
    // Geometry is being measured for this frame: avoid recursively queuing it.
    if (this.spaceEl !== null) this.spaceEl.style.transform = `translate(${pan.x}px, ${pan.y}px)`;
  }

  private flushDeckMotion(activeUiChanged: boolean): boolean {
    if (this.stageEl === null || !this.stageEl.isConnected) return false;
    this.cardDimensions?.flush();
    const geometry = this.deckMotionGeometry();
    if (activeUiChanged) this.updateActiveUi(geometry);
    else this.renderBookmarkEdgeTabs(this.stageEl, this.bookmarkedPaths(), geometry);
    this.positionCards(geometry);
    if (this.pointerLastX === null) this.queueRenderWindowRefresh(geometry);
    return this.drawerTransition.active(geometry.timestamp, VIEWPORT_CENTER_DURATION_MS);
  }

  private cancelRenderWindowRefresh(): void {
    if (this.renderRefreshFrame !== null) this.contentEl.win.cancelAnimationFrame(this.renderRefreshFrame);
    this.renderRefreshFrame = null;
    this.renderRefreshPending = false;
    this.renderRefreshQueued = false;
  }

  private rememberScrollPositions(): void {
    for (const card of this.renderedCards) {
      const path = card.dataset.path;
      const scroll = card.querySelector<HTMLElement>(".slipbox-card-scroll");
      if (path !== undefined && scroll !== null) {
        this.cardScrollPositions.set(path, scroll.scrollTop);
      }
    }
  }

  private unloadRenderComponents(): void {
    for (const component of this.renderComponents.values()) {
      component.unload();
    }
    this.renderComponents.clear();
  }

  private reconcileScrollPositions(): void {
    for (const path of this.cardScrollPositions.keys()) {
      if (this.plugin.index.filedByPath(path) === undefined) {
        this.cardScrollPositions.delete(path);
      }
    }
  }

}

function localBranchMovementForAction(
  action: SlipboxAction,
): LocalBranchMovement | null {
  switch (action) {
    case "move-backward-local-strand":
      return "backward";
    case "move-forward-local-strand":
      return "forward";
    case "move-to-local-strand-beginning":
      return "beginning";
    case "enter-address-inferred-strand":
      return "inferred";
    case "enter-explicit-supplementary-strand":
      return "explicit";
    case "move-to-higher-strand":
      return "higher";
    default:
      return null;
  }
}
