import type { TFile } from "obsidian";
import { errorMessage } from "./value-utils.js";

import type { CardIndexRuntime } from "./card-index-runtime.js";
import type { VaultCardIndex } from "./card-index.js";
import {
  EMPTY_DESK,
  createNamedPile,
  cardPosition,
  clearFiledCardsFromDesk,
  clearFiledCardsFromPile,
  deskContains,
  fileDeskCard,
  moveCardWithinPile,
  namePile,
  placeUnfiledCardAtPosition,
  placeUnfiledCardInPile,
  reconcileDesk,
  removeDeskPath,
  removeMissingCards,
  renameDeskPath,
  setPileExpanded,
  toggleFiledCard,
  type DeskCardCandidate,
  type DeskPilePosition,
  type DeskState,
} from "./desk-state.js";
import { deskNeedsSaving, restoreDesk, type SavedDesk } from "./desk-storage.js";

export interface DeskServiceEnvironment {
  readonly indexRuntime: CardIndexRuntime;
  refreshViews(reason?: "piles"): Promise<void>;
  /** The user changed something that is saved. */
  changed(): void;
  notify(message: string): void;
}

/**
 * Own the Desk state and every mutation of it.
 *
 * Only what the user does goes through `commit` and is saved. Discovering
 * notes, placing piles automatically and losing notes update the Desk in
 * memory alone, so opening a vault cannot overwrite piles from another device.
 */
export class DeskService {
  private current: DeskState;
  private positionRefreshPending = false;

  constructor(
    private readonly environment: DeskServiceEnvironment,
    saved: SavedDesk | null = null,
  ) {
    this.current = saved === null ? EMPTY_DESK : restoreDesk(saved);
  }

  get snapshot(): DeskState {
    return this.current;
  }

  /** Saved piles keep their IDs, so new IDs must differ between sessions. */
  createPileId(): string {
    const random = Math.random().toString(36).slice(2, 10);
    return `pile-${Date.now().toString(36)}-${random}`;
  }

  /** Show piles that another device saved. Reconcile them before publishing. */
  restore(saved: SavedDesk): void {
    this.current = restoreDesk(saved, this.current);
  }

  private commit(next: DeskState): void {
    const save = deskNeedsSaving(this.current, next);
    this.current = next;
    if (save) {
      this.environment.changed();
    }
  }

  async replace(next: DeskState): Promise<void> {
    this.commit(next);
    await this.environment.refreshViews("piles");
  }

  /** The first visible layout wins; stale measurements cannot move an existing pile. */
  initializePilePositions(positions: ReadonlyMap<string, DeskPilePosition>): void {
    let changed = false;
    const piles = this.current.piles.map((pile) => {
      const position = positions.get(pile.id);
      if (pile.position !== undefined || position === undefined ||
        !Number.isFinite(position.x) || !Number.isFinite(position.y)) return pile;
      changed = true;
      return { ...pile, position: { x: position.x, y: position.y } };
    });
    if (!changed) return;
    this.current = { ...this.current, piles };
    if (this.positionRefreshPending) return;
    this.positionRefreshPending = true;
    // Publish after the current render/layout stack, once for the entire batch.
    void Promise.resolve().then(async () => {
      this.positionRefreshPending = false;
      await this.environment.refreshViews("piles");
    }).catch((error: unknown) => {
      this.environment.notify(`Could not refresh Desk positions: ${errorMessage(error)}`);
    });
  }

  async toggleFile(file: TFile): Promise<void> {
    let available = false;
    const runtime = this.environment.indexRuntime;
    if (!runtime.index.isCurrentFiledCard(file)) runtime.queue();
    await runtime.ensureCurrent(() => {
      available = runtime.index.isCurrentFiledCard(file);
      if (available) {
        this.commit(toggleFiledCard(
          this.current,
          { cardRef: file.path, kind: "filed" },
          this.createPileId(),
        ));
      }
    });
    if (!available) {
      this.environment.notify("Only an available filed card can be pulled out.");
    }
  }

  positionOf(path: string) {
    return cardPosition(this.current, path);
  }

  isPileExpanded(id: string): boolean {
    return this.current.expandedPileIds.includes(id);
  }

  contains(path: string): boolean {
    return deskContains(this.current, path);
  }

  async setPileExpanded(pileId: string, expanded: boolean): Promise<void> {
    await this.replace(setPileExpanded(this.current, pileId, expanded));
  }

  /** Move a card one place within its pile. */
  async moveCardBy(path: string, delta: -1 | 1): Promise<void> {
    const position = this.positionOf(path);
    const target = position === null ? -1 : position.cardIndex + delta;
    if (position !== null && target >= 0 && target < position.pileSize) {
      await this.replace(moveCardWithinPile(
        this.current,
        position.pileId,
        position.cardIndex,
        target,
      ));
    }
  }

  async clearPile(pileId: string): Promise<void> {
    this.commit(clearFiledCardsFromPile(this.current, pileId));
    await this.environment.refreshViews();
  }

  async clearFiledCards(): Promise<void> {
    this.commit(clearFiledCardsFromDesk(this.current));
    await this.environment.refreshViews();
  }

  /** Return the new pile's ID. */
  async addNamedPile(name: string, position?: DeskPilePosition): Promise<string> {
    const id = this.createPileId();
    await this.replace(createNamedPile(this.current, id, name, position));
    return id;
  }

  /** Pass null to remove the name, which also removes an empty pile. */
  async namePile(pileId: string, name: string | null): Promise<void> {
    await this.replace(namePile(this.current, pileId, name));
  }

  async removeMissingCards(pileId: string): Promise<void> {
    await this.replace(removeMissingCards(this.current, pileId));
  }

  /** Take a card that the user deleted through Slipbox off the saved Desk. */
  forgetPath(path: string): void {
    this.commit(removeDeskPath(this.current, path));
  }

  /** A filed card returns to the Deck, unless its pile is named. */
  fileCard(path: string): void {
    this.commit(fileDeskCard(this.current, path));
  }

  renamePath(oldPath: string, newPath: string): void {
    this.commit(renameDeskPath(this.current, oldPath, newPath));
  }

  placeUnfiledAtPosition(path: string, position: DeskPilePosition): void {
    this.commit(placeUnfiledCardAtPosition(
      this.current,
      path,
      this.createPileId(),
      position,
    ));
  }

  /** If the pile has gone in the meantime, the card stays with the unfiled cards. */
  placeUnfiledInPile(path: string, pileId: string): void {
    this.commit(placeUnfiledCardInPile(this.current, path, pileId));
  }

  reconcile(snapshot: VaultCardIndex): void {
    const candidates: DeskCardCandidate[] = [
      ...snapshot.unfiled.map((file) => ({
        cardRef: file.path,
        kind: "unfiled" as const,
        modifiedTime: file.stat.mtime,
      })),
      ...snapshot.filed.map((card) => ({
        cardRef: card.path,
        kind: "filed" as const,
        modifiedTime: card.file.stat.mtime,
      })),
    ];
    this.current = reconcileDesk(this.current, candidates, this.createPileId());
  }

  pathsInPile(pileId: string): readonly string[] {
    return this.current.piles
      .find((pile) => pile.id === pileId)
      ?.cards.map((card) => card.cardRef) ?? [];
  }
}
