import {
  Notice,
  Plugin,
  TAbstractFile,
  TFile,
  TextFileView,
  getFrontMatterInfo,
  moment,
  normalizePath,
  setIcon,
  setTooltip,
  stringifyYaml,
  type WorkspaceLeaf,
} from "obsidian";
import type { DeckPositionMode } from "./deck-position.js";
import { errorMessage } from "./value-utils.js";

import { BookmarkService } from "./bookmark-service.js";
import { CanvasBridge } from "./canvas-bridge.js";
import {
  cardIndexConfig,
  settingsRefreshImpact,
  type SettingsRefreshImpact,
} from "./card-index-config.js";
import { CardIndexRuntime } from "./card-index-runtime.js";
import { CardIndex } from "./card-index.js";
import { disableRenderedCardTaskCheckboxes } from "./card-display.js";
import { issueStatusSummary } from "./card-metadata.js";
import { CardService } from "./card-service.js";
import {
  DECK_VIEW_TYPE,
  DeckView,
  type DeckRefreshReason,
} from "./deck-view.js";
import { DeskCanvasService } from "./desk-canvas-service.js";
import { DeskSaver } from "./desk-saver.js";
import { DeskService } from "./desk-service.js";
import { saveDesk } from "./desk-storage.js";
import { FilingService } from "./filing-service.js";
import { InlineEditRegistry } from "./inline-edit-registry.js";
import { MetadataCacheWaiter } from "./metadata-cache-waiter.js";
import {
  IssuesModal,
  promptForCanvas,
  promptForCardLink,
  promptForText,
} from "./modals.js";
import { promptForNewCardOptions } from "./new-card-modal.js";
import { splitNoteBody } from "./note-body.js";
import { PILES_VIEW_TYPE, PilesView } from "./piles-view.js";
import {
  SerializedPluginDataWriter,
  type PluginDataWriteResult,
} from "./plugin-data-writer.js";
import type { SlipboxPluginData } from "./plugin-state.js";
import { currentPluginData, loadPluginData } from "./plugin-state.js";
import { SlipboxSettingTab } from "./settings-tab.js";
import {
  DEFAULT_SETTINGS,
  SLIPBOX_ACTION_DEFINITIONS,
  SLIPBOX_DATA_SCHEMA_VERSION,
  normalizeCardSpread,
  normalizeSettings,
  type SlipboxAction,
  type SlipboxActionDefinition,
  type SlipboxSettings,
} from "./settings.js";
import { formatCurrentTimestamp } from "./timestamp.js";
import {
  deckPositionModeForPileCount,
} from "./workspace-layout.js";

export default class SlipboxPlugin extends Plugin {
  override settings: SlipboxSettings = DEFAULT_SETTINGS;
  index!: CardIndex;

  private problemStatusBarItem: HTMLElement | null = null;
  private cardSpreadSaveTimer: number | null = null;
  private startupDeckMode: DeckPositionMode | null = null;
  private recentDeckLeaf: WorkspaceLeaf | null = null;
  indexRuntime!: CardIndexRuntime;
  private dataWriter!: SerializedPluginDataWriter<void>;
  private externalRead: Promise<SlipboxPluginData | null> | null = null;
  inlineEdits!: InlineEditRegistry<DeckView>;
  bookmarks!: BookmarkService;
  deskService!: DeskService;
  private deskSaver!: DeskSaver;
  deskCanvas!: DeskCanvasService;
  cards!: CardService;
  filingService!: FilingService;

  override async onload(): Promise<void> {
    const loadedData: unknown = await this.loadData();
    const { data, reset } = loadPluginData(loadedData);
    this.settings = data.settings;
    this.index = new CardIndex(this.app, cardIndexConfig(this.settings));
    this.indexRuntime = new CardIndexRuntime(this.index, {
      schedule: (callback, delayMs) => window.setTimeout(callback, delayMs),
      cancelScheduled: (handle) => window.clearTimeout(handle as number),
      reconcile: (snapshot) => this.deskService.reconcile(snapshot),
      publish: (reason) => this.refreshDeckViews(reason),
      reportBackgroundError: (error) => {
        new Notice(`Could not refresh the card index: ${errorMessage(error)}`);
      },
    });
    this.dataWriter = new SerializedPluginDataWriter<void>({
      write: () => this.writeState(),
      reportError: (error) => {
        new Notice(`Could not save Slipbox Desk state: ${errorMessage(error)}`);
      },
    });
    const savedDesk = data.state.desk ?? null;
    this.deskSaver = new DeskSaver(savedDesk, {
      current: () => saveDesk(this.deskService.snapshot),
      write: () => this.persistState(),
      schedule: (callback, delayMs) => window.setTimeout(callback, delayMs),
      cancelScheduled: (handle) => window.clearTimeout(handle as number),
    });
    this.deskService = new DeskService({
      indexRuntime: this.indexRuntime,
      refreshViews: (reason) => this.refreshDeckViews(reason),
      changed: () => this.deskSaver.changed(),
      notify: (message) => { new Notice(message); },
    }, savedDesk);
    const cacheWaiter = new MetadataCacheWaiter<TFile>({
      current: (file, property) => {
        const value: unknown =
          this.app.metadataCache.getFileCache(file)?.frontmatter?.[property];
        return value;
      },
      subscribe: (callback) => {
        const eventRef = this.app.metadataCache.on("changed", callback);
        return () => this.app.metadataCache.offref(eventRef);
      },
      schedule: (callback, delayMs) => window.setTimeout(callback, delayMs),
      cancelScheduled: (handle) => window.clearTimeout(handle as number),
    });
    this.cards = new CardService({
      app: this.app,
      index: this.index,
      indexRuntime: this.indexRuntime,
      desk: this.deskService,
      cacheWaiter,
      settings: () => this.settings,
      timestamp: () => formatCurrentTimestamp(
        moment,
        this.settings.newNoteTimestampFormat,
      ),
      activeCreationSourcePath: () =>
        this.app.workspace.getActiveViewOfType(DeckView)?.activeCard?.file.path ??
        this.app.workspace.getActiveFile()?.path,
      promptForNewCardOptions: (placeholder) =>
        promptForNewCardOptions(this.app, placeholder),
      promptForLink: (suggestions) =>
        promptForCardLink(this.app, suggestions),
      normalizePath,
      serializeProperties: stringifyYaml,
      openFile: (file) => this.app.workspace.getLeaf(false).openFile(file),
      openDesk: async () => { await this.openDeck(); },
      focusDeskCard: (path) => this.focusDeskCardInViews(path),
      showDeskCard: async (path) => {
        const position = this.deskService.positionOf(path);
        if (position !== null) await this.goToPile(position.pileId, path);
      },
      notify: (message) => { new Notice(message); },
      copyText: (value) => navigator.clipboard.writeText(value),
    });
    this.filingService = new FilingService({
      app: this.app,
      index: this.index,
      indexRuntime: this.indexRuntime,
      desk: this.deskService,
      cards: this.cards,
      cacheWaiter,
      settings: () => this.settings,
      notify: (message) => { new Notice(message); },
    });
    this.bookmarks = new BookmarkService(data.state.bookmarks, {
      isAvailable: (path) => this.index.filedByPath(path) !== undefined,
      label: (path) => this.cards.filedLabel(path),
      changed: () => this.refreshBookmarkUi(),
      persist: () => this.persistState(),
      notify: (message) => { new Notice(message); },
    });
    this.inlineEdits = new InlineEditRegistry({
      fileAtPath: (path) => this.app.vault.getFileByPath(path),
      read: (file) => this.app.vault.read(file),
      process: async (file, update) => {
        await this.app.vault.process(file, update);
      },
      contentStart: (source) => getFrontMatterInfo(source).contentStart,
      body: (source, contentStart) => splitNoteBody(source, contentStart).body,
      flushOpenViews: (path) => this.flushObsidianTextViews(path),
      revealOwner: (owner) => this.app.workspace.revealLeaf(owner.leaf),
      notify: (message) => { new Notice(message); },
    });
    const canvas = new CanvasBridge(this.app);
    this.deskCanvas = new DeskCanvasService({
      pathsInPile: (pileId) => this.deskService.pathsInPile(pileId),
      hasActiveCanvas: () => canvas.hasActiveCanvas(),
      canvasFiles: () => canvas.canvasFiles(),
      chooseCanvas: (files) => promptForCanvas(this.app, files),
      promptPath: () => promptForText(
        this.app,
        "Create Canvas from pile",
        "Canvas filename or vault path",
      ),
      layoutActive: (paths) => canvas.layoutFilesOnActiveCanvas(paths),
      layout: (file, paths) => canvas.layoutFilesOnCanvas(file, paths),
      create: (path, paths) => canvas.createCanvas(path, paths),
      notify: (message) => { new Notice(message); },
    });
    this.addSettingTab(new SlipboxSettingTab(this.app, this, this));

    this.registerMarkdownPostProcessor(disableRenderedCardTaskCheckboxes);

    this.registerView(
      DECK_VIEW_TYPE,
      (leaf) => new DeckView(leaf, this),
    );
    this.registerView(PILES_VIEW_TYPE, (leaf) => new PilesView(leaf, this));
    this.registerHoverLinkSource(DECK_VIEW_TYPE, {
      display: "Slipbox Desk",
      defaultMod: false,
    });
    this.registerEvent(
      this.app.workspace.on("quit", (tasks) => {
        tasks.addPromise(this.inlineEdits.finishAll("quit"));
        tasks.addPromise(this.deskSaver.flush());
      }),
    );

    this.registerEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => {
        if (leaf?.view instanceof DeckView) {
          this.recentDeckLeaf = leaf;
          this.pileFocusChanged();
        }
      }),
    );

    this.addRibbonIcon("archive", "Open Slipbox Desk", () => {
      void this.openDeck();
    });

    this.problemStatusBarItem = this.addStatusBarItem();
    this.problemStatusBarItem.addClass("mod-clickable");
    this.registerDomEvent(this.problemStatusBarItem, "click", () => {
      void this.showIssues();
    });
    this.updateProblemStatusBarItem();

    this.registerCommands();
    if (reset) {
      new Notice(
        "Slipbox Desk reset settings from an earlier beta format. Path bookmarks were kept; review Slipbox settings and Obsidian hotkeys.",
      );
      void this.persistState();
    }
    this.app.workspace.onLayoutReady(() => {
      this.registerIndexEvents();
      void this.indexRuntime.refresh();
    });
  }

  override onunload(): void {
    void this.inlineEdits.finishAll("plugin-unload");
    void this.deskSaver.flush();
    this.indexRuntime.dispose();
    if (this.cardSpreadSaveTimer !== null) {
      window.clearTimeout(this.cardSpreadSaveTimer);
      this.cardSpreadSaveTimer = null;
      void this.persistState();
    }
  }

  async openDeck(): Promise<DeckView> {
    await this.indexRuntime.ensureCurrent();
    return this.revealDeck();
  }

  private async revealDeck(): Promise<DeckView> {
    let leaf: WorkspaceLeaf;
    const existing = this.currentDeckLeaf;
    if (existing === null) {
      leaf = this.app.workspace.getLeaf("tab");
      await leaf.setViewState({ type: DECK_VIEW_TYPE, active: true });
    } else {
      leaf = existing;
    }

    await this.app.workspace.revealLeaf(leaf);
    if (!(leaf.view instanceof DeckView)) {
      throw new Error("Obsidian did not create the Slipbox Desk view");
    }
    return leaf.view;
  }

  /** The Slipbox tab that was used last, or any other one that is open. */
  private get currentDeckLeaf(): WorkspaceLeaf | null {
    const leaves = this.app.workspace.getLeavesOfType(DECK_VIEW_TYPE);
    return leaves.find((leaf) => leaf === this.recentDeckLeaf) ?? leaves[0] ?? null;
  }

  private get currentDeck(): DeckView | null {
    const view = this.currentDeckLeaf?.view;
    return view instanceof DeckView ? view : null;
  }

  /** The Desk at a point of the window, given the elements there, topmost first. */
  deckAt(elements: readonly Element[]): DeckView | null {
    const top = elements[0];
    return top === undefined
      ? null
      : this.deckViews().find((view) => view.contentEl.contains(top)) ?? null;
  }

  async openPilesSidebar(): Promise<void> {
    const { workspace } = this.app;
    // The pane stays wherever the user has moved it.
    const existing = workspace.getLeavesOfType(PILES_VIEW_TYPE)[0];
    if (existing === undefined) {
      await workspace.ensureSideLeaf(PILES_VIEW_TYPE, "right", { reveal: true });
    } else {
      await workspace.revealLeaf(existing);
    }
  }

  get focusedPileId(): string | null {
    return this.currentDeck?.focusedPileId ?? null;
  }

  get focusedDeskCardPath(): string | null {
    return this.currentDeck?.focusedDeskCardPath ?? null;
  }

  get hasIndexedVault(): boolean {
    return this.startupDeckMode !== null;
  }

  pileFocusChanged(): void {
    for (const view of this.pilesViews()) {
      view.updateFocus();
    }
  }

  async goToPile(pileId: string, path?: string): Promise<void> {
    await (await this.activateDeck()).goToPile(pileId, path);
  }

  async goToCard(pileId: string, path: string): Promise<void> {
    await (await this.activateDeck()).goToCard(pileId, path);
  }

  async runDeskCardAction(
    action: SlipboxAction,
    pileId: string,
    path: string,
  ): Promise<void> {
    await (await this.activateDeck()).runDeskCardAction(action, pileId, path);
  }

  private async activateDeck(): Promise<DeckView> {
    const view = await this.openDeck();
    this.app.workspace.setActiveLeaf(view.leaf, { focus: true });
    return view;
  }

  /** Add an empty pile, and show it if a Desk is already on screen. */
  async addNamedPile(name: string): Promise<void> {
    await this.runAfterDeskEditing("piles-new-pile", async () => {
      const id = await this.deskService.addNamedPile(name);
      if (this.currentDeck?.contentEl.isShown() === true) {
        await this.goToPile(id);
      }
    });
  }

  async runAfterDeskEditing(
    reason: string,
    action: () => void | Promise<void>,
  ): Promise<boolean> {
    const view = this.currentDeck;
    if (view !== null) {
      return view.runAfterEditing(reason, action);
    }
    await action();
    return true;
  }

  async toggleDeckOrientation(): Promise<void> {
    await this.updateSettings({
      ...this.settings,
      deckOrientation: this.settings.deckOrientation === "horizontal" ? "vertical" : "horizontal",
    });
  }

  setCardSpread(value: number): void {
    const cardSpread = normalizeCardSpread(value);
    if (cardSpread === this.settings.cardSpread) {
      return;
    }
    this.settings = { ...this.settings, cardSpread };
    for (const view of this.deckViews()) {
      view.handleCardSpreadChanged();
    }
    if (this.cardSpreadSaveTimer !== null) {
      window.clearTimeout(this.cardSpreadSaveTimer);
    }
    this.cardSpreadSaveTimer = window.setTimeout(() => {
      this.cardSpreadSaveTimer = null;
      void this.persistState();
    }, 160);
  }

  private async flushObsidianTextViews(path: string): Promise<void> {
    const saves: Promise<void>[] = [];
    this.app.workspace.iterateAllLeaves((leaf) => {
      const view = leaf.view;
      if (view instanceof TextFileView && view.file?.path === path) {
        saves.push(view.save());
      }
    });
    await Promise.all(saves);
  }

  /**
   * Obsidian calls this when a sync service or another program replaces the
   * plugin data. Settings, bookmarks and piles share that file, so they are
   * reloaded together; otherwise the next save would undo the other change.
   */
  override async onExternalSettingsChange(): Promise<void> {
    const settings = this.settings;
    const bookmarks = this.bookmarks.items;
    const localDeskPending = this.deskSaver.pending;
    const read = this.readExternalData();
    this.externalRead = read;
    const data = await read;
    if (this.externalRead !== read) return;
    this.externalRead = null;
    if (data === null) return;

    // Choose the saved copy before yielding to the index. A bookmark save
    // while a previous render finishes must already carry these piles.
    const { desk } = data.state;
    const accepted = desk !== undefined && !localDeskPending && this.deskSaver.accept(desk);
    const next = this.cardSpreadSaveTimer === null
      ? data.settings
      : { ...data.settings, cardSpread: this.settings.cardSpread };
    const impact = this.settings === settings ? this.applySettings(next) : "none";
    if (this.bookmarks.items === bookmarks) this.bookmarks.load(data.state.bookmarks);
    await this.indexRuntime.refresh({
      reason: impact === "ordering" ? "ordering" : "index",
      afterReconcile: (snapshot) => {
        if (accepted && this.deskSaver.isCurrent(desk)) {
          this.deskService.restore(desk);
          this.deskService.reconcile(snapshot);
        }
      },
    });
  }

  private async readExternalData(): Promise<SlipboxPluginData | null> {
    try {
      return currentPluginData(await this.loadData());
    } catch {
      // The file may be half written. Obsidian reports its next change too.
      return null;
    }
  }

  /** Keep settings and index config aligned; callers persist and refresh. */
  private applySettings(value: SlipboxSettings): SettingsRefreshImpact {
    const previousSettings = this.settings;
    this.settings = normalizeSettings(value);
    this.indexRuntime.configure(cardIndexConfig(this.settings));
    return settingsRefreshImpact(previousSettings, this.settings);
  }

  async updateSettings(value: SlipboxSettings): Promise<void> {
    // Apply before persistence yields to events.
    const impact = this.applySettings(value);
    await this.persistState();
    switch (impact) {
      case "none":
        return;
      case "index":
      case "ordering":
        await this.indexRuntime.refresh({ reason: impact });
        return;
      case "branch-presentation":
        for (const view of this.deckViews()) {
      view.refreshBranchPresentation();
    }
        return;
      case "full":
        await this.refreshDeckViews();
    }
  }

  async showIssues(): Promise<void> {
    await this.indexRuntime.refresh();
    new IssuesModal(
      this.app,
      this.index.snapshot,
      this.settings.duplicateAddresses,
      {
        open: (path) => {
          const file = this.index.fileAtPath(path);
          if (file === undefined) {
            new Notice(`Could not find ${path}.`);
          } else {
            void this.cards.open(file);
          }
        },
      },
    ).open();
  }

  /**
   * Reflect the current issue count in the status bar. The item is hidden
   * entirely when the vault is clean, so a healthy vault shows no chrome.
   */
  private updateProblemStatusBarItem(): void {
    const item = this.problemStatusBarItem;
    if (item === null) {
      return;
    }
    const summary = issueStatusSummary(this.index.snapshot.issues);
    item.replaceChildren();
    if (summary === null) {
      item.hide();
      return;
    }
    item.show();
    item.toggleClass("is-error", summary.severity === "error");
    item.toggleClass("is-warning", summary.severity === "warning");
    const icon = item.createSpan({ cls: "slipbox-status-bar-icon" });
    setIcon(
      icon,
      summary.severity === "error" ? "alert-triangle" : "alert-circle",
    );
    item.createSpan({
      cls: "slipbox-status-bar-count",
      text: String(summary.count),
    });
    item.setAttr("aria-label", summary.description);
    setTooltip(item, summary.description, { placement: "top" });
  }

  private async beginFiling(file: TFile): Promise<void> {
    await this.indexRuntime.refresh();
    if (!this.cards.isUnfiled(file)) {
      new Notice("Only an unfiled card can enter filing mode.");
      return;
    }
    const view = await this.revealDeck();
    await view.startFiling(file);
  }

  private registerCommands(): void {
    this.addCommand({
      id: "open-deck",
      name: "Open",
      callback: () => void this.openDeck(),
    });

    this.addCommand({
      id: "open-piles-sidebar",
      name: "Open piles sidebar",
      callback: () => void this.openPilesSidebar(),
    });

    this.addCommand({
      id: "new-card",
      name: "New card",
      callback: () => void this.cards.createAndOpen("quick"),
    });

    this.addCommand({
      id: "new-card-with-title",
      name: "New card with options",
      callback: () => void this.cards.createAndOpen("options"),
    });

    this.addCommand({
      id: "new-card-on-desk",
      name: "New card on Desk",
      callback: () => void this.cards.createOnDesk("quick"),
    });

    this.addCommand({
      id: "new-card-with-title-on-desk",
      name: "New card with options on Desk",
      callback: () => void this.cards.createOnDesk("options"),
    });

    this.addCommand({
      id: "make-current-note-card",
      name: "Make active Markdown note a card",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        const available =
          file !== null &&
          file.extension === "md" &&
          this.cards.metadataState(file) === "ordinary";
        if (checking) {
          return available;
        }
        if (available && file !== null) {
          void this.cards.makeOrdinaryNoteCard(file);
        }
        return available;
      },
    });

    this.addCommand({
      id: "file-current-unfiled-card",
      name: "File active unfiled Markdown note",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        const available =
          file !== null && this.cards.isUnfiled(file);
        if (checking) {
          return available;
        }
        if (available && file !== null) {
          void this.beginFiling(file);
        }
        return available;
      },
    });

    this.addCommand({
      id: "insert-card-link",
      name: "Insert link to card…",
      editorCheckCallback: (checking, editor, ctx) => {
        const available = this.index.snapshot.filed.length > 0;
        if (checking) {
          return available;
        }
        if (available) {
          void this.cards.insertLink(editor, ctx);
        }
        return available;
      },
    });

    for (const definition of SLIPBOX_ACTION_DEFINITIONS) {
      this.registerSlipboxActionCommand(definition);
    }
  }

  private registerSlipboxActionCommand(
    definition: SlipboxActionDefinition,
  ): void {
    const command = {
      id: definition.commandId,
      name: definition.commandName,
      repeatable: definition.repeatable,
    };
    if (definition.id === "bookmarks") {
      this.addCommand({
        ...command,
        callback: () => void this.openDeck().then((view) => {
          view.runAction(definition.id);
        }),
      });
      return;
    }
    if (definition.id === "problems") {
      this.addCommand({
        ...command,
        checkCallback: (checking) => {
          const available = this.index.snapshot.issues.length > 0;
          if (!checking && available) {
            void this.showIssues();
          }
          return available;
        },
      });
      return;
    }
    this.addCommand({
      ...command,
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(DeckView);
        const available = view?.canRunCommandAction(definition.id) ?? false;
        if (checking) {
          return available;
        }
        if (available && view !== null) {
          view.runCommandAction(definition.id);
        }
        return available;
      },
    });
  }

  /**
   * Focus a newly placed Desk card in every Slipbox view.
   *
   * The Desk is shared plugin state rendered per view, while card focus is per
   * view, so each view focuses the card it has just rendered. Both Desk
   * creation paths leave the new card at the top of its pile, so focus
   * survives later reconciliation.
   */
  private focusDeskCardInViews(path: string): void {
    for (const view of this.deckViews()) {
      view.focusDeskCardAtPath(path);
    }
  }

  private registerIndexEvents(): void {
    this.registerEvent(
      this.app.metadataCache.on("changed", () => this.indexRuntime.queue()),
    );
    this.registerEvent(
      this.app.metadataCache.on("deleted", () => this.indexRuntime.queue()),
    );
    this.registerEvent(
      this.app.metadataCache.on("resolve", () => this.indexRuntime.queue()),
    );
    this.registerEvent(
      this.app.vault.on("create", () => this.indexRuntime.queue()),
    );
    this.registerEvent(
      this.app.vault.on("delete", (file) => this.handleDeletedFile(file)),
    );
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) =>
        this.handleRenamedFile(file, oldPath)),
    );
  }

  private async refreshDeckViews(
    reason: DeckRefreshReason = "full",
  ): Promise<void> {
    this.startupDeckMode ??= deckPositionModeForPileCount(
      this.deskService.snapshot.piles.length,
    );
    this.updateProblemStatusBarItem();
    for (const view of this.pilesViews()) {
      view.refresh();
    }
    await Promise.all(
      this.deckViews().map((view) => view.refresh(reason)),
    );
  }

  get startupDeckPositionMode(): DeckPositionMode {
    return this.startupDeckMode ?? "centered";
  }

  private deckViews(): DeckView[] {
    return this.app.workspace.getLeavesOfType(DECK_VIEW_TYPE)
      .flatMap((leaf) => leaf.view instanceof DeckView ? [leaf.view] : []);
  }

  private pilesViews(): PilesView[] {
    return this.app.workspace.getLeavesOfType(PILES_VIEW_TYPE)
      .flatMap((leaf) => leaf.view instanceof PilesView ? [leaf.view] : []);
  }

  private refreshBookmarkUi(): void {
    for (const view of this.deckViews()) {
      view.handleBookmarksChanged();
    }
  }

  private persistState(): Promise<PluginDataWriteResult> {
    return this.dataWriter.save();
  }

  private async writeState(): Promise<void> {
    // Snapshot when the write actually starts. Wait only for data, never for
    // view rendering, and include any newer read that arrived in the meantime.
    while (this.externalRead !== null) await this.externalRead;
    const write = this.deskSaver.beginWrite();
    await this.saveData({
      schemaVersion: SLIPBOX_DATA_SCHEMA_VERSION,
      settings: this.settings,
      state: {
        bookmarks: this.bookmarks.items,
        ...(write.desk === null ? {} : { desk: write.desk }),
      },
    } satisfies SlipboxPluginData);
    write.finish("saved");
  }

  private handleDeletedFile(file: TAbstractFile): void {
    this.inlineEdits.handlePathDeletion(file.path);
    // Sync can temporarily remove a note. Let the index mark its slot missing.
    for (const view of this.deckViews()) {
      view.handlePathDeletion(file.path);
    }
    void this.bookmarks.handlePathDeletion(file.path);
    this.indexRuntime.queue();
  }

  private handleRenamedFile(file: TAbstractFile, oldPath: string): void {
    this.inlineEdits.handlePathRename(oldPath, file.path);
    this.deskService.renamePath(oldPath, file.path);
    for (const view of this.deckViews()) {
      view.handlePathRename(oldPath, file.path);
    }
    void this.bookmarks.handlePathRename(oldPath, file.path);
    this.indexRuntime.queue();
  }

}
