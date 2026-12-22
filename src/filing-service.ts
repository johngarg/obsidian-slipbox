import type { App, TFile } from "obsidian";
import { errorMessage } from "./value-utils.js";

import { validateAddress } from "./address-order.js";
import type { CardIndexRuntime } from "./card-index-runtime.js";
import type { CardIndex } from "./card-index.js";
import type { FiledCardRecord } from "./card-metadata.js";
import type { CardService } from "./card-service.js";
import type { DeskService } from "./desk-service.js";
import {
  createFilingPreview,
  duplicateFilingMessage,
  filingPlacementMatches,
  type FilingPreview,
} from "./filing-preview.js";
import type { MetadataCacheWaiter } from "./metadata-cache-waiter.js";
import type { SlipboxSettings } from "./settings.js";

export type FileCardResult =
  | { readonly status: "filed" }
  | { readonly status: "preview-changed" }
  | { readonly status: "failed" };

export interface FilingServiceEnvironment {
  readonly app: App;
  readonly index: CardIndex;
  readonly indexRuntime: CardIndexRuntime;
  readonly desk: DeskService;
  readonly cards: CardService;
  readonly cacheWaiter: MetadataCacheWaiter<TFile>;
  settings(): SlipboxSettings;
  notify(message: string): void;
}

export class FilingService {
  constructor(private readonly environment: FilingServiceEnvironment) {}

  preview(file: TFile, address: string): FilingPreview {
    const settings = this.environment.settings();
    return createFilingPreview(
      this.environment.index.snapshot.filed,
      { path: file.path, address },
      this.environment.cards.title(file),
      settings.deckOrdering,
    );
  }

  async file(file: TFile, preview: FilingPreview): Promise<FileCardResult> {
    return this.environment.indexRuntime.suppressQueuedRefresh(async () => {
      let placementChanged = false;
      let duplicateCount = 0;
      try {
        this.assertSource(file, preview.sourcePath);
        if (!this.environment.cards.isUnfiled(file)) {
          throw new Error("The source card is no longer unfiled");
        }

        const preflight = this.environment.index.buildFilingOrder();
        if (!this.previewMatches(file, preview, preflight)) {
          return { status: "preview-changed" };
        }
        duplicateCount = this.blockedDuplicateCount(preview.address, preflight);
        if (duplicateCount > 0) {
          this.environment.notify(
            duplicateFilingMessage(preview.address, duplicateCount),
          );
          return { status: "failed" };
        }

        await this.environment.app.fileManager.processFrontMatter(
          file,
          (frontmatter: Record<string, unknown>) => {
            const property = this.environment.settings().addressProperty;
            const hasAddress = Object.prototype.hasOwnProperty.call(
              frontmatter,
              property,
            );
            const current = frontmatter[property];
            if (
              !hasAddress ||
              !(current === "" || current === null || current === undefined)
            ) {
              throw new Error(
                `The card is no longer unfiled; its ${property} was not changed`,
              );
            }

            const liveOrder = this.environment.index.buildFilingOrder();
            this.assertSource(file, preview.sourcePath);
            duplicateCount = this.blockedDuplicateCount(preview.address, liveOrder);
            if (duplicateCount > 0) {
              throw new Error("A duplicate address appeared during filing");
            }
            if (!this.previewMatches(file, preview, liveOrder)) {
              placementChanged = true;
              throw new Error("The previewed filing position changed");
            }
            frontmatter[property] = preview.address;
          },
        );

        const settings = this.environment.settings();
        const cacheReady = await this.environment.cacheWaiter.waitFor(
          file,
          settings.addressProperty,
          preview.address,
        );
        this.environment.desk.removePath(file.path);
        this.environment.notify(
          cacheReady
            ? `Filed ${this.environment.cards.title(file)} as ${preview.address}.`
            : `Filed ${this.environment.cards.title(file)} as ${preview.address}. Slipbox Desk will refresh when Obsidian finishes indexing it.`,
        );
        return { status: "filed" };
      } catch (error) {
        if (placementChanged) {
          return { status: "preview-changed" };
        }
        if (duplicateCount > 0) {
          this.environment.notify(
            duplicateFilingMessage(preview.address, duplicateCount),
          );
          return { status: "failed" };
        }
        this.environment.notify(`Could not file the card: ${errorMessage(error)}`);
        return { status: "failed" };
      }
    });
  }

  private blockedDuplicateCount(
    address: string,
    filed: readonly FiledCardRecord[],
  ): number {
    if (this.environment.settings().duplicateAddresses !== "problem") {
      return 0;
    }
    let count = 0;
    for (const card of filed) {
      if (card.address === address) count += 1;
    }
    return count;
  }

  private previewMatches(
    file: TFile,
    preview: FilingPreview,
    filed: readonly FiledCardRecord[],
  ): boolean {
    const settings = this.environment.settings();
    if (
      preview.ordering !== settings.deckOrdering ||
      !validateAddress(preview.address).valid
    ) {
      return false;
    }
    return filingPlacementMatches(
      filed,
      { path: file.path, address: preview.address },
      settings.deckOrdering,
      preview,
    );
  }

  private assertSource(file: TFile, expectedPath: string): void {
    if (
      file.path !== expectedPath ||
      this.environment.app.vault.getAbstractFileByPath(expectedPath) !== file
    ) {
      throw new Error("The source path no longer identifies the intended card");
    }
  }
}
