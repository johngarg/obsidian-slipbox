import type {
  App,
  Editor,
  MarkdownFileInfo,
  MarkdownView,
  TFile,
  TFolder,
} from "obsidian";
import { errorMessage, isRecord } from "./value-utils.js";

import { cardMetadataRecord, classifyCardAddress } from "./card-metadata.js";
import {
  CARD_COLOR_PROPERTY,
  parseCardColor,
  type CardColor,
} from "./card-color.js";
import { deleteCardWithConfirmation } from "./card-deletion.js";
import type { CardIndexRuntime } from "./card-index-runtime.js";
import type { CardIndex, FiledCard } from "./card-index.js";
import {
  buildCardLinkSuggestions,
  type CardLinkSuggestion,
} from "./card-link-suggestions.js";
import { generateFiledCardLink } from "./card-links.js";
import {
  resolveCardDisplayTitle,
  resolveCardTitle,
} from "./card-title.js";
import type { DeskService } from "./desk-service.js";
import type { DeskPilePosition } from "./desk-state.js";
import type { MetadataCacheWaiter } from "./metadata-cache-waiter.js";
import {
  newCardBasename,
  newCardFrontmatterTitle,
  newCardTitlePlaceholder,
  newNoteBasename,
  resolveNewCardInput,
  type NewCardCreationMode,
  type NewCardInput,
} from "./new-note.js";
import type { SlipboxSettings } from "./settings.js";

export type CardMetadataState = ReturnType<typeof classifyCardAddress>["kind"];

export interface CardServiceEnvironment {
  readonly app: App;
  readonly index: CardIndex;
  readonly indexRuntime: CardIndexRuntime;
  readonly desk: DeskService;
  readonly cacheWaiter: MetadataCacheWaiter<TFile>;
  settings(): SlipboxSettings;
  timestamp(): string;
  activeCreationSourcePath(): string | undefined;
  promptForNewCardOptions(placeholder: string): Promise<NewCardInput | null>;
  promptForLink(
    suggestions: readonly CardLinkSuggestion[],
  ): Promise<CardLinkSuggestion | null>;
  normalizePath(path: string): string;
  serializeProperties(properties: Record<string, string>): string;
  openFile(file: TFile): Promise<void>;
  openDesk(): Promise<void>;
  focusDeskCard(path: string): void;
  /** Bring the Desk forward, show the card and focus it. */
  showDeskCard(path: string): Promise<void>;
  notify(message: string): void;
  copyText(value: string): Promise<void>;
}

export class CardService {
  constructor(private readonly environment: CardServiceEnvironment) {}

  title(file: TFile): string {
    return resolveCardTitle(
      file.basename,
      this.environment.app.metadataCache.getFileCache(file)?.frontmatter,
      this.environment.settings(),
    );
  }

  displayTitle(file: TFile): string | null {
    return resolveCardDisplayTitle(
      file.basename,
      this.environment.app.metadataCache.getFileCache(file)?.frontmatter,
      this.environment.settings(),
    );
  }

  color(file: TFile): CardColor | null {
    const frontmatter =
      this.environment.app.metadataCache.getFileCache(file)?.frontmatter;
    return parseCardColor(frontmatter?.[CARD_COLOR_PROPERTY]);
  }

  metadataState(file: TFile): CardMetadataState {
    const settings = this.environment.settings();
    const rawFrontmatter: unknown =
      this.environment.app.metadataCache.getFileCache(file)?.frontmatter;
    const frontmatter = isRecord(rawFrontmatter) ? rawFrontmatter : undefined;
    return classifyCardAddress(cardMetadataRecord(file.path, frontmatter, settings.addressProperty)).kind;
  }

  isUnfiled(file: TFile): boolean {
    return this.metadataState(file) === "unfiled";
  }

  filedLabel(path: string): string {
    const card = this.environment.index.filedByPath(path);
    return card === undefined
      ? path
      : `${card.address} · ${this.title(card.file)}`;
  }

  open(file: TFile): Promise<void> {
    return this.environment.openFile(file);
  }

  async delete(file: TFile): Promise<boolean> {
    const { path } = file;
    try {
      const deleted = await deleteCardWithConfirmation(
        this.environment.app.fileManager,
        file,
      );
      if (deleted) {
        this.environment.desk.forgetPath(path);
      }
      return deleted;
    } catch (error) {
      this.environment.notify(
        `Could not delete ${this.title(file)}: ${errorMessage(error)}`,
      );
      return false;
    }
  }

  async makeOrdinaryNoteCard(file: TFile): Promise<void> {
    try {
      await this.environment.app.fileManager.processFrontMatter(
        file,
        (frontmatter: Record<string, unknown>) => {
          const property = this.environment.settings().addressProperty;
          if (classifyCardAddress(cardMetadataRecord(file.path, frontmatter, property)).kind !== "ordinary") {
            throw new Error(`This note already has a ${property} property`);
          }
          frontmatter[property] = "";
        },
      );
      this.environment.indexRuntime.queue();
      this.environment.notify(`${this.title(file)} is now an unfiled card.`);
    } catch (error) {
      this.environment.notify(
        `Could not make this note a card: ${errorMessage(error)}`,
      );
    }
  }

  async createAndOpen(creationMode: NewCardCreationMode): Promise<void> {
    await this.runCreation(async (file) => {
      await this.open(file);
      this.environment.indexRuntime.queue();
    }, creationMode);
  }

  async createOnDesk(creationMode: NewCardCreationMode): Promise<void> {
    await this.environment.openDesk();
    await this.createOnDeskAt(creationMode);
  }

  /** Create an unfiled card at the end of a pile and show it there. */
  async createInPile(pileId: string): Promise<void> {
    await this.runCreation(async (file) => {
      await this.refreshWithNewCard(file, () => {
        this.environment.desk.placeUnfiledInPile(file.path, pileId);
      });
      await this.environment.showDeskCard(file.path);
    }, "quick");
  }

  async createAtDeskPosition(
    position: DeskPilePosition,
    creationMode: NewCardCreationMode = "quick",
  ): Promise<void> {
    await this.createOnDeskAt(creationMode, position);
  }

  async insertLink(
    editor: Editor,
    context: MarkdownView | MarkdownFileInfo,
  ): Promise<void> {
    const chosen = await this.environment.promptForLink(this.linkSuggestions());
    if (chosen === null) {
      return;
    }
    const file = this.environment.index.fileAtPath(chosen.path);
    if (file === undefined) {
      this.environment.notify(
        "Could not insert the card link: the card no longer exists.",
      );
      return;
    }
    const link = generateFiledCardLink(
      this.environment.app,
      file,
      context.file?.path ?? "",
      chosen.address,
    );
    editor.focus();
    editor.replaceSelection(link);
  }

  async copyLink(card: FiledCard): Promise<void> {
    const sourcePath =
      this.environment.app.workspace.getActiveFile()?.path ?? "";
    const link = generateFiledCardLink(
      this.environment.app,
      card.file,
      sourcePath,
      card.address,
    );
    try {
      await this.environment.copyText(link);
      this.environment.notify(`Copied ${link}.`);
    } catch (error) {
      this.environment.notify(
        `Could not copy the card link: ${errorMessage(error)}`,
      );
    }
  }

  private async createOnDeskAt(
    creationMode: NewCardCreationMode,
    position?: DeskPilePosition,
  ): Promise<void> {
    await this.runCreation(async (file) => {
      await this.refreshWithNewCard(file, position === undefined
        ? undefined
        : () => {
          this.environment.desk.placeUnfiledAtPosition(file.path, position);
        });
      this.environment.focusDeskCard(file.path);
    }, creationMode);
  }

  /** Index a new note, placing its card before the Desk is drawn again. */
  private async refreshWithNewCard(
    file: TFile,
    place?: () => void,
  ): Promise<void> {
    const property = this.environment.settings().addressProperty;
    await this.environment.cacheWaiter.waitFor(file, property, "");
    await this.environment.indexRuntime.refresh({
      reason: "index",
      ...(place === undefined ? {} : { afterReconcile: place }),
    });
  }

  private async runCreation(
    complete: (file: TFile) => Promise<void>,
    creationMode: NewCardCreationMode,
  ): Promise<void> {
    try {
      const file = await this.createFile(creationMode);
      if (file !== null) {
        await complete(file);
      }
    } catch (error) {
      this.environment.notify(`Could not create a card: ${errorMessage(error)}`);
    }
  }

  /** Create the note only; callers choose opening or Desk placement explicitly. */
  private async createFile(
    creationMode: NewCardCreationMode,
    sourcePath = this.environment.activeCreationSourcePath(),
  ): Promise<TFile | null> {
    const settings = this.environment.settings();
    const timestamp = newNoteBasename("", this.environment.timestamp());
    const input = await resolveNewCardInput(
      creationMode,
      () => this.environment.promptForNewCardOptions(
        newCardTitlePlaceholder(timestamp, settings.titleSource),
      ),
    );
    if (input === null) {
      return null;
    }
    const { title, color } = input;
    const basename = newCardBasename(title, timestamp, settings.titleSource);
    const parent = this.newCardParent(sourcePath);
    const prefix = parent.isRoot() ? "" : `${parent.path}/`;
    let sequence = 0;
    let path: string;

    do {
      const suffix = sequence === 0 ? "" : ` ${sequence}`;
      path = this.environment.normalizePath(
        `${prefix}${basename}${suffix}.md`,
      );
      sequence += 1;
    } while (this.environment.app.vault.getAbstractFileByPath(path) !== null);

    const properties: Record<string, string> = {
      [settings.addressProperty]: "",
    };
    const frontmatterTitle = newCardFrontmatterTitle(
      title,
      settings.titleSource,
    );
    if (frontmatterTitle !== null) {
      properties[settings.titleProperty] = frontmatterTitle;
    }
    if (color !== null) {
      properties[CARD_COLOR_PROPERTY] = color;
    }
    const frontmatter = this.environment.serializeProperties(properties);
    return this.environment.app.vault.create(
      path,
      `---\n${frontmatter}---\n\n`,
    );
  }

  private newCardParent(sourcePath: string | undefined): TFolder {
    const path = this.environment.settings().newCardFolder;
    if (path === "") {
      return this.environment.app.fileManager.getNewFileParent(sourcePath ?? "");
    }
    const folder = this.environment.app.vault.getFolderByPath(path);
    if (folder === null) {
      throw new Error(
        `The configured new-card folder “${path}” is not a folder in this vault`,
      );
    }
    return folder;
  }

  private linkSuggestions(): readonly CardLinkSuggestion[] {
    return buildCardLinkSuggestions(
      this.environment.index.snapshot.filed.map((card) => ({
        path: card.path,
        address: card.address,
        title: this.title(card.file),
      })),
    );
  }
}
