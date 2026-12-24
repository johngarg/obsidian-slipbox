import {
  pileSequence,
  type DeskCard,
  type DeskCardKind,
  type DeskPile,
  type DeskPilePosition,
  type DeskState,
} from "./desk-state.js";
import { isRecord } from "./value-utils.js";

export interface SavedDeskCard {
  readonly path: string;
  readonly kind: DeskCardKind;
}

export interface SavedDeskPile {
  readonly id: string;
  readonly name?: string;
  /** Every card in pile order, whether or not its note is available. */
  readonly cards: readonly SavedDeskCard[];
  readonly position?: DeskPilePosition;
}

/** The part of the Desk that outlives a session and may sync between devices. */
export interface SavedDesk {
  readonly piles: readonly SavedDeskPile[];
  readonly unfiledPileId: string | null;
}

/** Leave out what belongs to one session: open piles and the card on show. */
export function saveDesk(state: DeskState): SavedDesk {
  return {
    piles: state.piles.map((pile) => ({
      id: pile.id,
      ...(pile.name === undefined ? {} : { name: pile.name }),
      cards: pileSequence(pile).map(({ cardRef, kind }) => ({
        path: cardRef,
        kind,
      })),
      ...(pile.position === undefined ? {} : {
        position: { x: pile.position.x, y: pile.position.y },
      }),
    })),
    unfiledPileId: state.unfiledPileId,
  };
}

/**
 * Rebuild the Desk with every card waiting for its note; reconciliation then
 * matches the cards to the index. Piles that `previous` also holds stay open
 * and keep showing the same card.
 */
export function restoreDesk(
  saved: SavedDesk,
  previous?: DeskState,
): DeskState {
  const ids = new Set(saved.piles.map((pile) => pile.id));
  return {
    piles: saved.piles.map((pile): DeskPile => {
      const top = previous?.piles.find((old) => old.id === pile.id)?.top;
      const cards = pile.cards.map(({ path, kind }): DeskCard => ({
        cardRef: path,
        kind,
      }));
      return {
        id: pile.id,
        ...(pile.name === undefined ? {} : { name: pile.name }),
        cards: [],
        ...(cards.length === 0 ? {} : {
          missing: cards.map((card, index) => ({
            card,
            after: cards[index - 1]?.cardRef ?? null,
          })),
        }),
        ...(top === undefined ? {} : { top }),
        ...(pile.position === undefined ? {} : { position: pile.position }),
      };
    }),
    expandedPileIds: previous?.expandedPileIds.filter((id) => ids.has(id)) ?? [],
    unfiledPileId: saved.unfiledPileId,
  };
}

export function deskNeedsSaving(before: DeskState, after: DeskState): boolean {
  if (before.unfiledPileId !== after.unfiledPileId ||
      before.piles.length !== after.piles.length) return true;
  return before.piles !== after.piles && before.piles.some((pile, index) => {
    const next = after.piles[index]!;
    if (pile === next) return false;
    if (pile.id !== next.id || pile.name !== next.name ||
        pile.position?.x !== next.position?.x || pile.position?.y !== next.position?.y) {
      return true;
    }
    // Paging a closed pile changes only its top. Avoid serializing the Desk.
    if (pile.cards === next.cards && pile.missing === next.missing) return false;
    const left = pileSequence(pile);
    const right = pileSequence(next);
    return left.length !== right.length || left.some((card, i) =>
      card.cardRef !== right[i]!.cardRef || card.kind !== right[i]!.kind);
  });
}

/** Load valid piles and discard every other stored shape. */
export function normalizeSavedDesk(value: unknown): SavedDesk | null {
  if (!isRecord(value) || !Array.isArray(value.piles)) {
    return null;
  }
  const ids = new Set<string>();
  const paths = new Set<string>();
  const piles: SavedDeskPile[] = [];
  for (const candidate of value.piles as readonly unknown[]) {
    if (
      !isRecord(candidate) ||
      typeof candidate.id !== "string" ||
      candidate.id === "" ||
      ids.has(candidate.id)
    ) {
      continue;
    }
    const name = typeof candidate.name === "string" &&
        candidate.id !== value.unfiledPileId
      ? candidate.name.trim()
      : "";
    const cards = normalizeCards(candidate.cards, paths);
    if (cards.length === 0 && name === "") {
      continue;
    }
    ids.add(candidate.id);
    const position = normalizePosition(candidate.position);
    piles.push({
      id: candidate.id,
      ...(name === "" ? {} : { name }),
      cards,
      ...(position === null ? {} : { position }),
    });
  }
  return {
    piles,
    unfiledPileId: typeof value.unfiledPileId === "string" &&
        ids.has(value.unfiledPileId)
      ? value.unfiledPileId
      : null,
  };
}

function normalizeCards(value: unknown, seen: Set<string>): SavedDeskCard[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return (value as readonly unknown[]).flatMap((card): SavedDeskCard[] => {
    if (
      !isRecord(card) ||
      typeof card.path !== "string" ||
      card.path === "" ||
      (card.kind !== "filed" && card.kind !== "unfiled") ||
      seen.has(card.path)
    ) {
      return [];
    }
    seen.add(card.path);
    return [{ path: card.path, kind: card.kind }];
  });
}

function normalizePosition(value: unknown): DeskPilePosition | null {
  return isRecord(value) &&
      typeof value.x === "number" && Number.isFinite(value.x) &&
      typeof value.y === "number" && Number.isFinite(value.y)
    ? { x: value.x, y: value.y }
    : null;
}
