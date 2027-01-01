import { fnv1a } from "./hash.js";
import { pathIsAtOrBelow, renamePathReference } from "./path-reference.js";

export type DeskCardKind = "filed" | "unfiled";

export interface DeskCard {
  readonly cardRef: string;
  readonly kind: DeskCardKind;
}

export interface DeskCardCandidate extends DeskCard {
  readonly modifiedTime: number;
}

/** A card whose note is unavailable, for example because it has not synced yet. */
export interface MissingDeskCard {
  readonly card: DeskCard;
  /** The card before it in the complete pile, or null at the start. */
  readonly after: string | null;
}

export interface DeskPile {
  readonly id: string;
  /** Named piles remain on the Desk when empty. */
  readonly name?: string;
  /** Cards with an available note, in pile order. */
  readonly cards: readonly DeskCard[];
  /** Cards waiting for their note, in pile order. See `pileSequence`. */
  readonly missing?: readonly MissingDeskCard[];
  /** The card shown while the pile is closed. Session only; defaults to the first. */
  readonly top?: string;
  readonly position?: DeskPilePosition;
}

export interface DeskPilePosition {
  /** Pile centre in CSS pixels relative to the centre of the panned workspace. */
  readonly x: number;
  readonly y: number;
}

export interface DeskState {
  readonly piles: readonly DeskPile[];
  /** Expanded piles in activation order; the last is the active pull-out target. */
  readonly expandedPileIds: readonly string[];
  /** The startup pile that receives newly discovered unfiled cards while it exists. */
  readonly unfiledPileId: string | null;
}

export interface DeskStackJitter {
  readonly rotationDegrees: number;
  readonly offsetX: number;
  readonly offsetY: number;
}

export const EMPTY_DESK: DeskState = {
  piles: [],
  expandedPileIds: [],
  unfiledPileId: null,
};

/** The complete order of a pile, with unavailable cards back in their places. */
export function pileSequence(
  pile: Pick<DeskPile, "cards" | "missing">,
): readonly DeskCard[] {
  if (pile.missing === undefined) {
    return pile.cards;
  }
  const sequence = [...pile.cards];
  for (const { card, after } of pile.missing) {
    const previous = after === null
      ? -1
      : sequence.findIndex((candidate) => candidate.cardRef === after);
    sequence.splice(
      after !== null && previous < 0 ? sequence.length : previous + 1,
      0,
      card,
    );
  }
  return sequence;
}

/** A missing or stale selection falls back to the first available card. */
export function pileTopIndex(pile: Pick<DeskPile, "cards" | "top">): number {
  if (pile.cards.length === 0) return -1;
  if (pile.top === undefined) return 0;
  return Math.max(0, pile.cards.findIndex((card) => card.cardRef === pile.top));
}

/** The card a closed pile shows. Browsing a closed pile never changes its order. */
export function pileTopCard(
  pile: Pick<DeskPile, "cards" | "top">,
): DeskCard | undefined {
  return pile.cards[pileTopIndex(pile)];
}

/** True when a card is visible: its pile is open, or it is on top of a closed one. */
export function deskCardIsShown(state: DeskState, cardRef: string): boolean {
  const position = cardPosition(state, cardRef);
  const pile = position === null ? undefined : state.piles[position.pileIndex];
  return pile !== undefined && (
    state.expandedPileIds.includes(pile.id) ||
    pileTopCard(pile)?.cardRef === cardRef
  );
}

/** The user-facing name of a pile, falling back to its place on the Desk. */
export function pileLabel(
  state: DeskState,
  pileId: string,
  unfiledLabel: string,
): string {
  const index = state.piles.findIndex((pile) => pile.id === pileId);
  return state.piles[index]?.name ??
    (pileId === state.unfiledPileId ? unfiledLabel : `Pile ${index + 1}`);
}

export function createNamedPile(
  state: DeskState,
  pileId: string,
  name: string,
  position?: DeskPilePosition,
): DeskState {
  const trimmed = name.trim();
  if (
    trimmed === "" ||
    pileId === "" ||
    state.piles.some((pile) => pile.id === pileId)
  ) {
    return state;
  }
  const next = {
    ...state,
    piles: [...state.piles, { id: pileId, name: trimmed, cards: [] }],
  };
  return position === undefined ? next : setPilePosition(next, pileId, position);
}

/** Name a pile, or pass null to remove its name. The Unfiled pile has no name. */
export function namePile(
  state: DeskState,
  pileId: string,
  name: string | null,
): DeskState {
  const pile = state.piles.find((candidate) => candidate.id === pileId);
  const trimmed = name?.trim();
  if (
    pile === undefined ||
    pileId === state.unfiledPileId ||
    trimmed === "" ||
    pile.name === trimmed
  ) {
    return state;
  }
  const { name: _previous, ...unnamed } = pile;
  return replacePile(
    state,
    trimmed === undefined ? unnamed : { ...unnamed, name: trimmed },
  );
}

/** Forget the cards of a pile whose notes are unavailable. */
export function removeMissingCards(state: DeskState, pileId: string): DeskState {
  const pile = state.piles.find((candidate) => candidate.id === pileId);
  if (pile?.missing === undefined) {
    return state;
  }
  const { missing: _missing, ...remaining } = pile;
  return replacePile(state, remaining);
}

export function createPile(
  state: DeskState,
  pileId: string,
  cards: readonly DeskCard[],
  pileIndex = state.piles.length,
): DeskState {
  if (pileId === "" || state.piles.some((pile) => pile.id === pileId)) {
    return state;
  }
  const occupied = new Set(allDeskCardRefs(state));
  const unique: DeskCard[] = [];
  for (const card of cards) {
    if (card.cardRef !== "" && !occupied.has(card.cardRef)) {
      occupied.add(card.cardRef);
      unique.push(card);
    }
  }
  if (unique.length === 0) {
    return state;
  }
  const piles = [...state.piles];
  piles.splice(clampInsertionIndex(pileIndex, piles.length), 0, {
    id: pileId,
    cards: unique,
  });
  return cleanDesk({ ...state, piles });
}

export function addUniqueCardToPile(
  state: DeskState,
  pileId: string,
  card: DeskCard,
  cardIndex = Number.POSITIVE_INFINITY,
): DeskState {
  if (card.cardRef === "" || deskContains(state, card.cardRef)) {
    return state;
  }
  const pileIndex = state.piles.findIndex((pile) => pile.id === pileId);
  if (pileIndex < 0) {
    return state;
  }
  const piles = [...state.piles];
  const cards = [...piles[pileIndex]!.cards];
  cards.splice(clampInsertionIndex(cardIndex, cards.length), 0, card);
  piles[pileIndex] = { ...piles[pileIndex]!, cards };
  return cleanDesk({ ...state, piles });
}

export function removeCard(state: DeskState, cardRef: string): DeskState {
  return cleanDesk({
    ...state,
    piles: state.piles.map((pile) => filterPile(
      pile,
      (card) => card.cardRef !== cardRef,
    )),
  });
}

export function moveCardWithinPile(
  state: DeskState,
  pileId: string,
  fromIndex: number,
  toIndex: number,
): DeskState {
  const pileIndex = state.piles.findIndex((pile) => pile.id === pileId);
  const pile = state.piles[pileIndex];
  if (
    pile === undefined ||
    fromIndex < 0 ||
    fromIndex >= pile.cards.length ||
    pile.cards.length < 2
  ) {
    return state;
  }
  const cards = [...pile.cards];
  const [card] = cards.splice(fromIndex, 1);
  if (card === undefined) {
    return state;
  }
  cards.splice(clampInsertionIndex(toIndex, cards.length), 0, card);
  const piles = [...state.piles];
  piles[pileIndex] = { ...pile, cards };
  return cleanDesk({ ...state, piles });
}

/** Show the previous or next card of a closed pile without reordering it. */
export function cyclePileTopCard(
  state: DeskState,
  pileId: string,
  direction: -1 | 1,
): DeskState {
  const pile = state.piles.find((candidate) => candidate.id === pileId);
  if (pile === undefined || pile.cards.length < 2) {
    return state;
  }
  const current = pileTopIndex(pile);
  const next = pile.cards[
    (current + direction + pile.cards.length) % pile.cards.length
  ]!;
  return replacePile(state, { ...pile, top: next.cardRef });
}

export function moveCardBetweenPiles(
  state: DeskState,
  cardRef: string,
  targetPileId: string,
  targetIndex = Number.POSITIVE_INFINITY,
): DeskState {
  const source = cardPosition(state, cardRef);
  const targetPile = state.piles.find((pile) => pile.id === targetPileId);
  if (source === null || targetPile === undefined) {
    return state;
  }
  if (source.pileId === targetPileId) {
    return moveCardWithinPile(
      state,
      source.pileId,
      source.cardIndex,
      targetIndex,
    );
  }
  const card = state.piles[source.pileIndex]!.cards[source.cardIndex];
  if (card === undefined) {
    return state;
  }
  let next = removeCard(state, cardRef);
  next = addUniqueCardToPile(next, targetPileId, card, targetIndex);
  return next;
}

/**
 * Put a card directly before or after another card of a pile, which can be the
 * pile it is already in. A card that is not on the Desk is a filed one from the
 * Deck. The neighbour can be a missing card, because those keep their places in
 * the order.
 */
export function placeCardBeside(
  state: DeskState,
  cardRef: string,
  pileId: string,
  neighbourRef: string,
  side: "before" | "after",
): DeskState {
  const source = cardPosition(state, cardRef);
  const card = source === null
    ? { cardRef, kind: "filed" as const }
    : state.piles[source.pileIndex]?.cards[source.cardIndex];
  const target = state.piles.find((pile) => pile.id === pileId);
  if (cardRef === "" || card === undefined || target === undefined) {
    return state;
  }
  const order = pileSequence(target);
  const next = order.filter((candidate) => candidate.cardRef !== cardRef);
  const neighbour = next.findIndex((candidate) => candidate.cardRef === neighbourRef);
  if (neighbour < 0) {
    return state;
  }
  next.splice(neighbour + (side === "after" ? 1 : 0), 0, card);
  if (next.length === order.length && next.every((candidate, index) => candidate === order[index])) {
    return state;
  }
  const missing = missingRefs([target]);
  return replacePile(
    source === null || source.pileId === pileId ? state : removeCard(state, cardRef),
    arrangePile(target, next, (candidate) =>
      candidate !== card && missing.has(candidate.cardRef)),
  );
}

/**
 * Add or move a filed card to a one-based pile in the current visible order.
 * Invalid ordinals and same-pile requests preserve object identity.
 */
export function placeFiledCardInPileOrdinal(
  state: DeskState,
  cardRef: string,
  ordinal: number,
): DeskState {
  if (!Number.isInteger(ordinal) || ordinal <= 0 || cardRef === "") {
    return state;
  }
  const target = state.piles[ordinal - 1];
  if (target === undefined) {
    return state;
  }
  const source = cardPosition(state, cardRef);
  if (source?.pileId === target.id) {
    return state;
  }
  if (source === null) {
    return addUniqueCardToPile(state, target.id, {
      cardRef,
      kind: "filed",
    });
  }
  const card = state.piles[source.pileIndex]?.cards[source.cardIndex];
  if (card?.kind !== "filed") {
    return state;
  }
  return moveCardBetweenPiles(state, cardRef, target.id);
}

export function splitCardIntoNewPile(
  state: DeskState,
  cardRef: string,
  newPileId: string,
  pileIndex?: number,
): DeskState {
  const source = cardPosition(state, cardRef);
  if (
    source === null ||
    newPileId === "" ||
    state.piles.some((pile) => pile.id === newPileId)
  ) {
    return state;
  }
  const card = state.piles[source.pileIndex]!.cards[source.cardIndex];
  if (card === undefined) {
    return state;
  }
  const sourcePileId = source.pileId;
  const insertAt = pileIndex ?? source.pileIndex + 1;
  const withoutCard = removeCard(state, cardRef);
  const adjustedIndex = insertAt > source.pileIndex &&
      !withoutCard.piles.some((pile) => pile.id === sourcePileId)
    ? insertAt - 1
    : insertAt;
  const next = createPile(withoutCard, newPileId, [card], adjustedIndex);
  return sourcePileId === state.unfiledPileId &&
      !next.piles.some((pile) => pile.id === sourcePileId)
    ? { ...next, unfiledPileId: null }
    : next;
}

/** True when merging would discard the name of the pile being moved. */
export function mergeLosesName(
  state: DeskState,
  sourcePileId: string,
  targetPileId: string,
): boolean {
  const source = state.piles.find((pile) => pile.id === sourcePileId);
  const target = state.piles.find((pile) => pile.id === targetPileId);
  return source?.name !== undefined &&
    target !== undefined &&
    source !== target &&
    (target.name !== undefined || target.id === state.unfiledPileId);
}

/** Append a pile to another, keeping the source name when the target has none. */
export function mergePiles(
  state: DeskState,
  sourcePileId: string,
  targetPileId: string,
): DeskState {
  if (sourcePileId === targetPileId) {
    return state;
  }
  const sourceIndex = state.piles.findIndex((pile) => pile.id === sourcePileId);
  const targetIndex = state.piles.findIndex((pile) => pile.id === targetPileId);
  const source = state.piles[sourceIndex];
  const target = state.piles[targetIndex];
  if (source === undefined || target === undefined) {
    return state;
  }
  const missing = missingRefs([source, target]);
  const merged = arrangePile(
    target.name === undefined &&
        source.name !== undefined &&
        targetPileId !== state.unfiledPileId
      ? { ...target, name: source.name }
      : target,
    [...pileSequence(target), ...pileSequence(source)],
    (card) => missing.has(card.cardRef),
  );
  const piles = state.piles.flatMap((pile): DeskPile[] => {
    if (pile.id === sourcePileId) {
      return [];
    }
    return [pile.id === targetPileId ? merged : pile];
  });
  return cleanDesk({
    ...state,
    piles,
    expandedPileIds: state.expandedPileIds.map((pileId) =>
      pileId === sourcePileId ? targetPileId : pileId),
    unfiledPileId: state.unfiledPileId === sourcePileId
      ? null
      : state.unfiledPileId,
  });
}

export function reorderPiles(
  state: DeskState,
  fromIndex: number,
  toIndex: number,
): DeskState {
  if (
    fromIndex < 0 ||
    fromIndex >= state.piles.length ||
    state.piles.length < 2
  ) {
    return state;
  }
  const piles = [...state.piles];
  const [pile] = piles.splice(fromIndex, 1);
  if (pile === undefined) {
    return state;
  }
  piles.splice(clampInsertionIndex(toIndex, piles.length), 0, pile);
  return cleanDesk({ ...state, piles });
}

export function movePileToOrdinalBoundary(
  state: DeskState,
  pileId: string,
  boundary: "front" | "back",
): DeskState {
  const fromIndex = state.piles.findIndex((pile) => pile.id === pileId);
  if (fromIndex < 0) {
    return state;
  }
  const toIndex = boundary === "front" ? state.piles.length - 1 : 0;
  return fromIndex === toIndex
    ? state
    : reorderPiles(state, fromIndex, toIndex);
}

/**
 * Put a pile directly before or after another in the Desk order. That order
 * numbers the piles and decides which is drawn on top. The list of piles shows
 * Unfiled out of place, so moves name a neighbour instead of an index.
 */
export function movePileBeside(
  state: DeskState,
  pileId: string,
  neighbourId: string,
  side: "before" | "after",
): DeskState {
  const from = state.piles.findIndex((pile) => pile.id === pileId);
  const neighbour = state.piles.findIndex((pile) => pile.id === neighbourId);
  if (from < 0 || neighbour < 0 || from === neighbour) {
    return state;
  }
  // The pile is taken out first, which moves later piles one place back.
  const to = neighbour + (side === "after" ? 1 : 0) - (from < neighbour ? 1 : 0);
  return to === from ? state : reorderPiles(state, from, to);
}

export function setPilePosition(
  state: DeskState,
  pileId: string,
  position: DeskPilePosition,
): DeskState {
  if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) {
    return state;
  }
  const pileIndex = state.piles.findIndex((pile) => pile.id === pileId);
  const pile = state.piles[pileIndex];
  if (pile === undefined) {
    return state;
  }
  const piles = [...state.piles];
  piles[pileIndex] = {
    ...pile,
    position: { x: position.x, y: position.y },
  };
  return { ...state, piles };
}

export function placeFiledCardAtPosition(
  state: DeskState,
  cardRef: string,
  newPileId: string,
  position: DeskPilePosition,
): DeskState {
  if (
    cardRef === "" ||
    deskContains(state, cardRef) ||
    !Number.isFinite(position.x) ||
    !Number.isFinite(position.y)
  ) {
    return state;
  }
  const withPile = createPile(state, newPileId, [{
    cardRef,
    kind: "filed",
  }]);
  return withPile === state
    ? state
    : setPilePosition(withPile, newPileId, position);
}

export function placeUnfiledCardAtPosition(
  state: DeskState,
  cardRef: string,
  newPileId: string,
  position: DeskPilePosition,
): DeskState {
  const withoutCard = removeCard(state, cardRef);
  const withPile = createPile(withoutCard, newPileId, [{
    cardRef,
    kind: "unfiled",
  }]);
  return setPilePosition(withPile, newPileId, position);
}

/**
 * Put a new unfiled card at the end of a pile. A closed pile shows it on top
 * without changing the order of its cards.
 */
export function placeUnfiledCardInPile(
  state: DeskState,
  cardRef: string,
  pileId: string,
): DeskState {
  const target = state.piles.find((pile) => pile.id === pileId);
  if (cardRef === "" || target === undefined) {
    return state;
  }
  let next: DeskState;
  if (target.cards.some((card) => card.cardRef === cardRef)) {
    // Discovery puts new notes first in Unfiled. An explicit placement there
    // still belongs at the end, including after any missing notes.
    const last = pileSequence(target).at(-1);
    if (pileId !== state.unfiledPileId || last === undefined || last.cardRef === cardRef) {
      return state;
    }
    next = placeCardBeside(state, cardRef, pileId, last.cardRef, "after");
  } else {
    next = addUniqueCardToPile(removeCard(state, cardRef), pileId, {
      cardRef,
      kind: "unfiled",
    });
  }
  const placed = next.piles.find((pile) => pile.id === pileId);
  return placed === undefined || next.expandedPileIds.includes(pileId)
    ? next
    : replacePile(next, { ...placed, top: cardRef });
}

export function clearFiledCardsFromPile(
  state: DeskState,
  pileId: string,
): DeskState {
  return cleanDesk({
    ...state,
    piles: state.piles.map((pile) => pile.id === pileId
      ? filterPile(pile, (card) => card.kind === "unfiled")
      : pile),
  });
}

export function clearFiledCardsFromDesk(state: DeskState): DeskState {
  return cleanDesk({
    ...state,
    piles: state.piles.map((pile) => filterPile(
      pile,
      (card) => card.kind === "unfiled",
    )),
  });
}

/** Filing keeps a card in a named pile and returns it to the Deck from any other. */
export function fileDeskCard(state: DeskState, cardRef: string): DeskState {
  const pile = state.piles.find((candidate) =>
    pileSequence(candidate).some((card) => card.cardRef === cardRef));
  if (pile === undefined) {
    return state;
  }
  if (pile.name === undefined) {
    return removeCard(state, cardRef);
  }
  const missing = missingRefs([pile]);
  return replacePile(state, arrangePile(
    pile,
    pileSequence(pile).map((card) => card.cardRef === cardRef
      ? { cardRef, kind: "filed" }
      : card),
    (card) => missing.has(card.cardRef),
  ));
}

export function renameDeskPath(
  state: DeskState,
  oldPath: string,
  newPath: string,
): DeskState {
  const seen = new Set<string>();
  return cleanDesk({
    ...state,
    piles: state.piles.map((pile) => {
      const missing = missingRefs([pile]);
      const renamedMissing = new Set<string>();
      const sequence = pileSequence(pile).flatMap((card): DeskCard[] => {
        const cardRef = renamePathReference(card.cardRef, oldPath, newPath);
        if (cardRef === "" || seen.has(cardRef)) {
          return [];
        }
        seen.add(cardRef);
        if (missing.has(card.cardRef)) {
          renamedMissing.add(cardRef);
        }
        return [{ ...card, cardRef }];
      });
      return arrangePile(
        pile.top === undefined
          ? pile
          : { ...pile, top: renamePathReference(pile.top, oldPath, newPath) },
        sequence,
        (card) => renamedMissing.has(card.cardRef),
      );
    }),
  });
}

export function removeDeskPath(state: DeskState, path: string): DeskState {
  return cleanDesk({
    ...state,
    piles: state.piles.map((pile) => filterPile(
      pile,
      (card) => !pathIsAtOrBelow(card.cardRef, path),
    )),
  });
}

/**
 * Match every pile to the available cards. A card without an available note
 * keeps its place until the note returns, because it may still be syncing or
 * waiting to be indexed. A newly filed card leaves the Desk unless its pile is
 * named.
 */
export function matchDeskCards(
  state: DeskState,
  availableCards: readonly DeskCard[],
): DeskState {
  const available = new Map(
    availableCards
      .filter((card) => card.cardRef !== "")
      .map((card) => [card.cardRef, card.kind] as const),
  );
  const shown = new Set(allDeskCardRefs(state));
  const seen = new Set<string>();
  return cleanDesk({
    ...state,
    piles: state.piles.map((pile) => {
      const missing = missingRefs([pile]);
      const sequence = pileSequence(pile).flatMap((card): DeskCard[] => {
        const kind = available.get(card.cardRef);
        if (
          seen.has(card.cardRef) ||
          (missing.has(card.cardRef) && shown.has(card.cardRef)) ||
          (card.kind === "unfiled" && kind === "filed" && pile.name === undefined)
        ) {
          return [];
        }
        seen.add(card.cardRef);
        return [{ cardRef: card.cardRef, kind: kind ?? card.kind }];
      });
      return arrangePile(
        pile,
        sequence,
        (card) => !available.has(card.cardRef),
      );
    }),
  });
}

export function reconcileDesk(
  state: DeskState,
  candidates: readonly DeskCardCandidate[],
  newUnfiledPileId: string,
): DeskState {
  const eligible = uniqueCandidates(candidates);
  let next = matchDeskCards(state, eligible);
  const present = new Set(allDeskCardRefs(next));
  const discovered = eligible
    .filter((card) => card.kind === "unfiled" && !present.has(card.cardRef))
    .sort(compareInitialCards)
    .map(({ cardRef, kind }) => ({ cardRef, kind }));
  if (discovered.length === 0) {
    return next;
  }
  const home = next.unfiledPileId === null
    ? undefined
    : next.piles.find((pile) => pile.id === next.unfiledPileId);
  if (home !== undefined) {
    const { top: _top, ...pile } = home;
    return replacePile(next, { ...pile, cards: [...discovered, ...pile.cards] });
  }
  next = createPile(next, newUnfiledPileId, discovered);
  return next.piles.some((pile) => pile.id === newUnfiledPileId)
    ? { ...next, unfiledPileId: newUnfiledPileId }
    : next;
}

export function toggleFiledCard(
  state: DeskState,
  card: DeskCard,
  newPileId: string,
): DeskState {
  if (card.kind !== "filed") {
    return state;
  }
  if (deskContains(state, card.cardRef)) {
    return removeCard(state, card.cardRef);
  }
  const activePileId = state.expandedPileIds[state.expandedPileIds.length - 1];
  const expanded = activePileId === undefined
    ? undefined
    : state.piles.find((pile) => pile.id === activePileId);
  return expanded === undefined
    ? createPile(state, newPileId, [card])
    : addUniqueCardToPile(state, expanded.id, card);
}

export function setPileExpanded(
  state: DeskState,
  pileId: string,
  expanded: boolean,
): DeskState {
  const pile = state.piles.find((candidate) => candidate.id === pileId);
  if (pile === undefined || (expanded && pile.cards.length === 0)) {
    return state;
  }
  const withoutPile = state.expandedPileIds.filter((id) => id !== pileId);
  if (!expanded && withoutPile.length === state.expandedPileIds.length) {
    return state;
  }
  if (!expanded) {
    return { ...state, expandedPileIds: withoutPile };
  }
  const { top: _top, ...opened } = pile;
  return {
    ...(pile.top === undefined ? state : replacePile(state, opened)),
    expandedPileIds: [...withoutPile, pileId],
  };
}

export function collapseAllPiles(state: DeskState): DeskState {
  return state.expandedPileIds.length === 0
    ? state
    : { ...state, expandedPileIds: [] };
}

export function deskContains(state: DeskState, cardRef: string): boolean {
  return state.piles.some((pile) =>
    pile.cards.some((card) => card.cardRef === cardRef));
}

export function deskHasFiledCards(state: DeskState): boolean {
  return state.piles.some(pileHasFiledCards);
}

/** Names of the piles that would lose cards if every filed card were returned. */
export function namedPilesWithFiledCards(state: DeskState): readonly string[] {
  return state.piles.flatMap((pile) =>
    pile.name !== undefined && pileHasFiledCards(pile) ? [pile.name] : []);
}

export function pileHasFiledCards(pile: DeskPile): boolean {
  return pile.cards.some((card) => card.kind === "filed") ||
    pile.missing?.some(({ card }) => card.kind === "filed") === true;
}

/** Stable pseudo-random offsets keep a pile tactile without flickering on rerender. */
export function deskStackJitter(cardRef: string, depth: number): DeskStackJitter {
  let hash = fnv1a(cardRef);
  hash ^= Math.imul(Math.max(0, Math.trunc(depth)) + 1, -1640531527);
  const unsigned = hash >>> 0;
  return {
    rotationDegrees: ((unsigned % 401) - 200) / 100,
    offsetX: ((unsigned >>> 9) % 9) - 4,
    offsetY: Math.max(0, Math.max(0, Math.trunc(depth)) * 2 + ((unsigned >>> 17) % 3) - 1),
  };
}

export function cardPosition(
  state: DeskState,
  cardRef: string,
): Readonly<{
  pileId: string;
  pileIndex: number;
  cardIndex: number;
  pileSize: number;
}> | null {
  for (let pileIndex = 0; pileIndex < state.piles.length; pileIndex += 1) {
    const pile = state.piles[pileIndex];
    if (pile === undefined) {
      continue;
    }
    const cardIndex = pile.cards.findIndex((card) => card.cardRef === cardRef);
    if (cardIndex >= 0) {
      return { pileId: pile.id, pileIndex, cardIndex, pileSize: pile.cards.length };
    }
  }
  return null;
}

export function insertionIndexForPoint(
  point: number,
  itemCentres: readonly number[],
): number {
  const index = itemCentres.findIndex((centre) => point < centre);
  return index < 0 ? itemCentres.length : index;
}

function cleanDesk(state: DeskState): DeskState {
  const piles = state.piles.filter((pile) =>
    pile.cards.length > 0 || pile.missing !== undefined || pile.name !== undefined);
  const ids = new Set(piles.map((pile) => pile.id));
  const openable = new Set(piles
    .filter((pile) => pile.cards.length > 0)
    .map((pile) => pile.id));
  return {
    piles,
    expandedPileIds: state.expandedPileIds.filter(
      (pileId, index, expandedPileIds) =>
        openable.has(pileId) && expandedPileIds.indexOf(pileId) === index,
    ),
    unfiledPileId: state.unfiledPileId !== null && ids.has(state.unfiledPileId)
      ? state.unfiledPileId
      : null,
  };
}

function replacePile(state: DeskState, next: DeskPile): DeskState {
  return cleanDesk({
    ...state,
    piles: state.piles.map((pile) => pile.id === next.id ? next : pile),
  });
}

/** Split a complete pile order into available and missing cards. */
function arrangePile(
  pile: DeskPile,
  sequence: readonly DeskCard[],
  isMissing: (card: DeskCard) => boolean,
): DeskPile {
  const cards: DeskCard[] = [];
  const missing: MissingDeskCard[] = [];
  let after: string | null = null;
  for (const card of sequence) {
    if (isMissing(card)) {
      missing.push({ card, after });
    } else {
      cards.push(card);
    }
    after = card.cardRef;
  }
  const { missing: _missing, top, ...rest } = pile;
  return {
    ...rest,
    cards,
    ...(missing.length === 0 ? {} : { missing }),
    ...(top === undefined || !cards.some((card) => card.cardRef === top)
      ? {}
      : { top }),
  };
}

function filterPile(
  pile: DeskPile,
  keep: (card: DeskCard) => boolean,
): DeskPile {
  const sequence = pileSequence(pile);
  const kept = sequence.filter(keep);
  if (kept.length === sequence.length) {
    return pile;
  }
  const missing = missingRefs([pile]);
  return arrangePile(pile, kept, (card) => missing.has(card.cardRef));
}

function missingRefs(piles: readonly DeskPile[]): ReadonlySet<string> {
  return new Set(piles.flatMap((pile) =>
    pile.missing?.map(({ card }) => card.cardRef) ?? []));
}

function allDeskCardRefs(state: DeskState): string[] {
  return state.piles.flatMap((pile) => pile.cards.map((card) => card.cardRef));
}

function clampInsertionIndex(index: number, length: number): number {
  if (!Number.isFinite(index)) {
    return index < 0 ? 0 : Math.max(0, length);
  }
  return Math.max(0, Math.min(Math.max(0, length), Math.trunc(index)));
}

function uniqueCandidates(
  candidates: readonly DeskCardCandidate[],
): DeskCardCandidate[] {
  const seen = new Set<string>();
  return candidates.filter((card) => {
    if (card.cardRef === "" || seen.has(card.cardRef)) {
      return false;
    }
    seen.add(card.cardRef);
    return true;
  });
}

function compareInitialCards(
  left: DeskCardCandidate,
  right: DeskCardCandidate,
): number {
  return right.modifiedTime - left.modifiedTime ||
    left.cardRef.localeCompare(right.cardRef);
}
