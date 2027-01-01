import {
  pileLabel,
  pileSequence,
  pileTopCard,
  type DeskPile,
  type DeskState,
} from "./desk-state.js";

export interface PileCardRow {
  readonly path: string;
  readonly address?: string;
  readonly title: string;
  /** The card's note is unavailable, and its place is being kept. */
  readonly missing: boolean;
}

export interface PileRow {
  readonly id: string;
  /** The pile's one-based place in the Desk order, as used by the keyboard. */
  readonly number: number;
  readonly label: string;
  readonly named: boolean;
  readonly unfiled: boolean;
  readonly count: number;
  readonly missing: number;
  /** What is in the pile, in one line. */
  readonly detail: string;
  /** The pile's cards in order, when they are listed below the row. */
  readonly cards?: readonly PileCardRow[];
}

export interface PileRowText {
  readonly unfiledLabel: string;
  /** The address of a filed card, or undefined when it has none. */
  address(path: string): string | undefined;
  title(path: string): string;
}

/** A narrow list cannot show more, and a pile can hold hundreds of cards. */
const ADDRESSES_IN_DETAIL = 12;

function missingDetail(count: number): string {
  return `${count} note${count === 1 ? "" : "s"} not found`;
}

function pileDetail(pile: DeskPile, text: PileRowText): string {
  const missing = pile.missing?.length ?? 0;
  const top = pileTopCard(pile);
  if (top === undefined) {
    return missing === 0 ? "Empty" : missingDetail(missing);
  }
  const addresses: string[] = [];
  for (const card of pile.cards) {
    const address = text.address(card.cardRef);
    if (address !== undefined) addresses.push(address);
    if (addresses.length === ADDRESSES_IN_DETAIL) break;
  }
  const cards = addresses.length === 0
    ? text.title(top.cardRef)
    : addresses.join(" · ");
  // The warning comes first, because a long list of cards is cut off.
  return missing === 0 ? cards : `${missingDetail(missing)} · ${cards}`;
}

function pileCardRows(pile: DeskPile, text: PileRowText): readonly PileCardRow[] {
  const missing = new Set(pile.missing?.map(({ card }) => card.cardRef));
  return pileSequence(pile).map(({ cardRef: path }): PileCardRow => {
    const address = text.address(path);
    return {
      path,
      ...(address === undefined ? {} : { address }),
      title: text.title(path),
      missing: missing.has(path),
    };
  });
}

/**
 * The piles as a list, with the cards of the listed piles. Unfiled is shown first wherever it lies in the Desk
 * order; the other piles follow that order.
 */
export function pileRows(
  state: DeskState,
  text: PileRowText,
  listed: ReadonlySet<string> = new Set(),
): readonly PileRow[] {
  const rows = state.piles.map((pile, index): PileRow => ({
    id: pile.id,
    number: index + 1,
    label: pileLabel(state, pile.id, text.unfiledLabel),
    named: pile.name !== undefined,
    unfiled: pile.id === state.unfiledPileId,
    count: pile.cards.length,
    missing: pile.missing?.length ?? 0,
    detail: pileDetail(pile, text),
    ...(listed.has(pile.id) ? { cards: pileCardRows(pile, text) } : {}),
  }));
  return [
    ...rows.filter((row) => row.unfiled),
    ...rows.filter((row) => !row.unfiled),
  ];
}

export interface PileRowNeighbour {
  readonly id: string;
  readonly side: "before" | "after";
}

/** The row to move past when a pile goes one place up or down the list. */
export function adjacentPileRow(
  rows: readonly PileRow[],
  pileId: string,
  direction: -1 | 1,
): PileRowNeighbour | null {
  const movable = rows.filter((row) => !row.unfiled);
  const index = movable.findIndex((row) => row.id === pileId);
  const neighbour = index < 0 ? undefined : movable[index + direction];
  return neighbour === undefined
    ? null
    : { id: neighbour.id, side: direction < 0 ? "before" : "after" };
}

/** Where a dragged row would land. Bounds are those of the movable rows, in order. */
export function pileRowDropTarget(
  y: number,
  rows: readonly { readonly id: string; readonly middle: number }[],
  draggedId: string,
): PileRowNeighbour | null {
  const index = rows.findIndex((row) => y < row.middle);
  const gap = index < 0 ? rows.length : index;
  const previous = rows[gap - 1];
  const next = rows[gap];
  // Both edges of the dragged row keep it in place. Translating either
  // gap to Desk order could move the row across the pinned Unfiled pile.
  if (previous?.id === draggedId || next?.id === draggedId) return null;
  if (next !== undefined) return { id: next.id, side: "before" };
  return previous === undefined ? null : { id: previous.id, side: "after" };
}

/** Where a dragged card would land: beside a listed card, or at the end of a pile. */
export interface PileCardDrop {
  readonly pileId: string;
  readonly beside?: { readonly path: string; readonly side: "before" | "after" };
}

/** A pile's place in the list, from its row to the last of its listed cards. */
export interface PileBounds {
  readonly id: string;
  readonly top: number;
  readonly rowBottom: number;
  readonly bottom: number;
  readonly cards: readonly { readonly path: string; readonly middle: number }[];
}

/** The space between two piles belongs to the upper one. */
export function pileCardDropTarget(
  y: number,
  piles: readonly PileBounds[],
): PileCardDrop | null {
  const pile = piles.filter(({ top }) => top <= y).at(-1);
  if (pile === undefined || (pile === piles.at(-1) && y > pile.bottom)) {
    return null;
  }
  const last = pile.cards.at(-1);
  if (y < pile.rowBottom || last === undefined) {
    return { pileId: pile.id };
  }
  const next = pile.cards.find((card) => y < card.middle);
  return {
    pileId: pile.id,
    beside: next === undefined
      ? { path: last.path, side: "after" }
      : { path: next.path, side: "before" },
  };
}
