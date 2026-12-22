import type { App, TFile } from "obsidian";
import { getFrontMatterInfo, getLinkpath } from "obsidian";

import { indexFiledBacklinks } from "./backlinks.js";
import {
  EMPTY_EXPLICIT_BRANCH_INDEX,
  indexExplicitBranches,
  type ExplicitBranch,
  type ExplicitBranchIndex,
} from "./branch-links.js";
import { cardIndexConfigChange, type CardIndexConfig } from "./card-index-config.js";
import { resolveFiledCardLink } from "./card-links.js";
import {
  buildFiledCardLookups,
  cardMetadataRecord,
  indexCardMetadata,
  type CardMetadataIndex,
  type FiledCardLookups,
  type FiledCardRecord,
} from "./card-metadata.js";
import {
  EMPTY_INFERRED_STRUCTURE,
  buildInferredStructure,
  type InferredStructureIndex,
} from "./inferred-structure.js";

export interface FiledCard extends FiledCardRecord {
  readonly file: TFile;
}

export interface VaultCardIndex extends CardMetadataIndex {
  readonly lookups: FiledCardLookups<FiledCard>;
  readonly filed: readonly FiledCard[];
  readonly unfiled: readonly TFile[];
  readonly backlinksByTargetPath: ReadonlyMap<string, readonly FiledCard[]>;
  readonly explicitBranches: ExplicitBranchIndex;
  readonly inferredStructure: InferredStructureIndex;
}

const EMPTY_INDEX: VaultCardIndex = {
  lookups: buildFiledCardLookups<FiledCard>([]),
  filed: [],
  unfiled: [],
  unfiledPaths: [],
  issues: [],
  backlinksByTargetPath: new Map(),
  explicitBranches: EMPTY_EXPLICIT_BRANCH_INDEX,
  inferredStructure: EMPTY_INFERRED_STRUCTURE,
};

const NO_BACKLINKS: readonly FiledCard[] = [];
const NO_FILED_CARDS: readonly FiledCard[] = [];
const NO_BRANCHES: readonly ExplicitBranch[] = [];

/** A lightweight, cache-backed index over all Markdown files in the vault. */
export class CardIndex {
  private current: VaultCardIndex = EMPTY_INDEX;

  constructor(
    private readonly app: App,
    private config: CardIndexConfig,
  ) {}

  get snapshot(): VaultCardIndex {
    return this.current;
  }

  configure(config: CardIndexConfig): boolean {
    const changed = cardIndexConfigChange(this.config, config) !== "unchanged";
    // Replace every option together so a refresh cannot see a partial update.
    this.config = config;
    return changed;
  }

  /** Read fresh placement data without building lookup maps or link indexes. */
  buildFilingOrder(): readonly FiledCardRecord[] {
    // Both policies retain every occupant. Only a full snapshot needs duplicate reports.
    return this.classify(this.app.vault.getMarkdownFiles(), {
      ...this.config,
      duplicatePolicy: "allowed",
    }).filed;
  }

  private classify(
    markdownFiles: readonly TFile[],
    { addressProperty, ordering, duplicatePolicy }: CardIndexConfig,
  ): CardMetadataIndex {
    const records = markdownFiles.map((file) => cardMetadataRecord(
      file.path,
      this.app.metadataCache.getFileCache(file)?.frontmatter,
      addressProperty,
    ));
    return indexCardMetadata(records, addressProperty, ordering, duplicatePolicy);
  }

  /** Build a complete snapshot without changing the shared published index. */
  buildSnapshot(): VaultCardIndex {
    const config = this.config;
    const markdownFiles = this.app.vault.getMarkdownFiles();
    const indexed = this.classify(markdownFiles, config);
    const filesByPath = new Map(markdownFiles.map((file) => [file.path, file]));
    const filed: FiledCard[] = [];

    for (const record of indexed.filed) {
      const file = filesByPath.get(record.path);
      if (file !== undefined) {
        filed.push({ ...record, file });
      }
    }

    const unfiled = indexed.unfiledPaths
      .map((path) => filesByPath.get(path))
      .filter((file): file is TFile => file !== undefined);
    const lookups = buildFiledCardLookups(filed);
    const backlinksByTargetPath = indexFiledBacklinks(
      lookups.byPath,
      this.app.metadataCache.resolvedLinks,
    );

    const explicitBranches = config.explicitBranchLinks
      ? indexExplicitBranches(
        filed.map((card, deckIndex) => ({
          path: card.path,
          address: card.address,
          deckIndex,
          links: this.app.metadataCache.getFileCache(card.file)?.links ?? [],
        })),
        {
          enabled: true,
          resolveTargetPath: (link, sourcePath) => resolveFiledCardLink(
            getLinkpath(link),
            sourcePath,
            {
              resolveFile: (linkPath, path) =>
                this.app.metadataCache.getFirstLinkpathDest(linkPath, path),
              filedPathForFile: (file) => lookups.byPath.get(file.path)?.path,
              firstFiledPathAtAddress: (address) =>
                lookups.byAddress.get(address)?.[0]?.path,
            },
          )?.path,
        },
      )
      : EMPTY_EXPLICIT_BRANCH_INDEX;
    const inferredStructure = config.inferAddressBranches
      ? buildInferredStructure(filed, config.ordering)
      : EMPTY_INFERRED_STRUCTURE;
    return {
      ...indexed,
      lookups,
      filed,
      unfiled,
      backlinksByTargetPath,
      explicitBranches,
      inferredStructure,
    };
  }

  /** Replace the shared query snapshot as one atomic publication step. */
  publish(snapshot: VaultCardIndex): void {
    this.current = snapshot;
  }

  filedByPath(path: string): FiledCard | undefined {
    return this.current.lookups.byPath.get(path);
  }

  filedByFile(file: TFile): FiledCard | undefined {
    return this.filedByPath(file.path);
  }

  /** A path may have been deleted, reused or edited before the next index event. */
  isCurrentFiledCard(file: TFile): boolean {
    const card = this.filedByPath(file.path);
    if (card?.file !== file || this.fileAtPath(file.path) !== file) return false;
    const metadata = this.app.metadataCache.getFileCache(file)?.frontmatter;
    return cardMetadataRecord(file.path, metadata, this.config.addressProperty).address === card.address;
  }

  filedAtAddress(address: string): readonly FiledCard[] {
    return this.current.lookups.byAddress.get(address) ?? NO_FILED_CARDS;
  }

  firstFiledAtAddress(address: string): FiledCard | undefined {
    return this.filedAtAddress(address)[0];
  }

  filedIndexForPath(path: string | null): number {
    return path === null ? -1 : this.current.lookups.indexByPath.get(path) ?? -1;
  }

  fileAtPath(path: string): TFile | undefined {
    return this.app.vault.getFileByPath(path) ?? undefined;
  }

  backlinksForPath(path: string): readonly FiledCard[] {
    return this.current.backlinksByTargetPath.get(path) ?? NO_BACKLINKS;
  }

  incomingBranchesForPath(path: string): readonly ExplicitBranch[] {
    return this.current.explicitBranches.incomingByTargetPath.get(path) ?? NO_BRANCHES;
  }

  /** Read only the note body, excluding the YAML frontmatter block. */
  async readBody(file: TFile): Promise<string> {
    const source = await this.app.vault.cachedRead(file);
    return source.slice(getFrontMatterInfo(source).contentStart);
  }
}
