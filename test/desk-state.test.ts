import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  EMPTY_DESK,
  addUniqueCardToPile,
  cardPosition,
  clearFiledCardsFromDesk,
  clearFiledCardsFromPile,
  collapseAllPiles,
  createNamedPile,
  createPile,
  cyclePileTopCard,
  deskCardIsShown,
  deskHasFiledCards,
  deskStackJitter,
  fileDeskCard,
  insertionIndexForPoint,
  matchDeskCards,
  mergeLosesName,
  mergePiles,
  moveCardBetweenPiles,
  moveCardWithinPile,
  movePileToOrdinalBoundary,
  namePile,
  placeCardBeside,
  placeFiledCardAtPosition,
  placeFiledCardInPileOrdinal,
  placeUnfiledCardAtPosition,
  placeUnfiledCardInPile,
  pileLabel,
  pileSequence,
  pileTopCard,
  reconcileDesk,
  removeCard,
  removeDeskPath,
  removeMissingCards,
  renameDeskPath,
  reorderPiles,
  setPileExpanded,
  setPilePosition,
  splitCardIntoNewPile,
  toggleFiledCard,
  type DeskCard,
  type DeskCardCandidate,
  type DeskState,
} from "../src/desk-state.js";

const unfiled = (cardRef: string, modifiedTime = 0): DeskCardCandidate => ({
  cardRef,
  kind: "unfiled",
  modifiedTime,
});
const filed = (cardRef: string): DeskCard => ({ cardRef, kind: "filed" });

function desk(...piles: readonly DeskCard[][]): DeskState {
  return {
    piles: piles.map((cards, index) => ({ id: `pile-${index + 1}`, cards })),
    expandedPileIds: [],
    unfiledPileId: piles.length > 0 ? "pile-1" : null,
  };
}

function permutations<T>(values: readonly T[]): T[][] {
  return values.length === 0 ? [[]] : values.flatMap((value, index) =>
    permutations(values.filter((_, other) => other !== index))
      .map((rest) => [value, ...rest]));
}

describe("working piles", () => {

  test("constructs one deterministic newest-first pile from unfiled cards", () => {
    const state = reconcileDesk(EMPTY_DESK, [
      unfiled("B.md", 20),
      unfiled("C.md", 30),
      unfiled("A.md", 20),
    ], "startup");
    assert.deepEqual(state, {
      piles: [{
        id: "startup",
        cards: [unfiled("C.md"), unfiled("A.md"), unfiled("B.md")].map(
          ({ cardRef, kind }) => ({ cardRef, kind }),
        ),
      }],
      expandedPileIds: [],
      unfiledPileId: "startup",
    });
  });

  test("creates piles and enforces unique card membership", () => {
    let state = createPile(EMPTY_DESK, "one", [filed("A.md"), filed("A.md")]);
    state = createPile(state, "two", [filed("A.md"), filed("B.md")]);
    state = addUniqueCardToPile(state, "one", filed("B.md"));
    assert.deepEqual(state.piles.map((pile) => pile.cards.map((card) => card.cardRef)), [
      ["A.md"],
      ["B.md"],
    ]);
  });

  test("places a new unfiled card in its own positioned pile", () => {
    const state = reconcileDesk(EMPTY_DESK, [
      unfiled("Existing.md", 1),
      unfiled("New.md", 2),
    ], "home");
    const next = placeUnfiledCardAtPosition(
      state,
      "New.md",
      "placed",
      { x: 125, y: -48 },
    );

    assert.deepEqual(next.piles, [
      {
        id: "home",
        cards: [{ cardRef: "Existing.md", kind: "unfiled" }],
      },
      {
        id: "placed",
        cards: [{ cardRef: "New.md", kind: "unfiled" }],
        position: { x: 125, y: -48 },
      },
    ]);
    assert.equal(next.unfiledPileId, "home");
  });

  test("puts a new unfiled card at the end of a pile, on top while it is closed", () => {
    let state: DeskState = { ...desk([filed("A.md"), filed("B.md")]), unfiledPileId: null };
    state = reconcileDesk(state, [
      { ...filed("A.md"), modifiedTime: 1 }, { ...filed("B.md"), modifiedTime: 1 }, unfiled("New.md", 2),
    ], "home");
    assert.equal(state.unfiledPileId, "home");
    const closed = placeUnfiledCardInPile(state, "New.md", "pile-1");
    // The Unfiled pile that the new note opened is gone again.
    assert.deepEqual(closed.piles, [{
      id: "pile-1", top: "New.md",
      cards: [filed("A.md"), filed("B.md"), { cardRef: "New.md", kind: "unfiled" }],
    }]);
    assert.equal(closed.unfiledPileId, null);
    const open = placeUnfiledCardInPile(setPileExpanded(state, "pile-1", true), "New.md", "pile-1");
    assert.equal(open.piles[0]?.top, undefined);
    assert.deepEqual(open.expandedPileIds, ["pile-1"]);
    const empty = placeUnfiledCardInPile(createNamedPile(state, "draft", "Draft"), "New.md", "draft");
    assert.equal(empty.piles.find((pile) => pile.id === "draft")?.cards[0]?.cardRef, "New.md");
    // A card of Unfiled is already there, and a pile can go while the note is made.
    assert.equal(placeUnfiledCardInPile(state, "New.md", "home"), state);
    assert.equal(placeUnfiledCardInPile(state, "New.md", "gone"), state);
  });

  test("places a filed Deck card in its own positioned pile", () => {
    const state = desk([unfiled("Existing.md")]);
    const next = placeFiledCardAtPosition(
      state,
      "Filed.md",
      "placed",
      { x: -75, y: 140 },
    );

    assert.deepEqual(next.piles, [
      state.piles[0],
      {
        id: "placed",
        cards: [filed("Filed.md")],
        position: { x: -75, y: 140 },
      },
    ]);
    assert.deepEqual(next.expandedPileIds, []);
  });

  test("does not reposition an existing card or accept invalid placement", () => {
    const state = desk([filed("Filed.md")]);
    assert.equal(
      placeFiledCardAtPosition(
        state,
        "Filed.md",
        "duplicate",
        { x: 10, y: 20 },
      ),
      state,
    );
    assert.equal(
      placeFiledCardAtPosition(
        state,
        "Other.md",
        "invalid",
        { x: Number.NaN, y: 20 },
      ),
      state,
    );
    assert.equal(
      placeFiledCardAtPosition(
        state,
        "Other.md",
        "invalid",
        { x: 10, y: Number.POSITIVE_INFINITY },
      ),
      state,
    );
    assert.equal(
      placeFiledCardAtPosition(
        state,
        "Other.md",
        "pile-1",
        { x: 10, y: 20 },
      ),
      state,
    );
  });

  test("pulls into a singleton or the expanded pile and toggles back to Deck", () => {
    let state = toggleFiledCard(EMPTY_DESK, filed("A.md"), "one");
    state = setPileExpanded(state, "one", true);
    state = toggleFiledCard(state, filed("B.md"), "unused");
    assert.deepEqual(state.piles[0]?.cards.map((card) => card.cardRef), ["A.md", "B.md"]);
    state = toggleFiledCard(state, filed("A.md"), "unused");
    assert.deepEqual(state.piles[0]?.cards.map((card) => card.cardRef), ["B.md"]);
  });

  test("expands piles independently and pulls into the most recently expanded pile", () => {
    let state = desk([filed("A.md")], [filed("B.md")]);
    state = setPileExpanded(state, "pile-1", true);
    state = setPileExpanded(state, "pile-2", true);
    assert.deepEqual(state.expandedPileIds, ["pile-1", "pile-2"]);

    state = toggleFiledCard(state, filed("C.md"), "unused");
    assert.deepEqual(state.piles[1]?.cards.map((card) => card.cardRef), ["B.md", "C.md"]);

    state = setPileExpanded(state, "pile-1", false);
    assert.deepEqual(state.expandedPileIds, ["pile-2"]);
    state = setPileExpanded(state, "pile-2", false);
    assert.deepEqual(state.expandedPileIds, []);
  });

  test("collapses every expanded pile at once", () => {
    let state = desk([filed("A.md")], [filed("B.md")]);
    assert.equal(collapseAllPiles(state), state);
    state = setPileExpanded(state, "pile-1", true);
    state = setPileExpanded(state, "pile-2", true);
    const collapsed = collapseAllPiles(state);
    assert.deepEqual(collapsed.expandedPileIds, []);
    assert.equal(collapsed.piles, state.piles);
  });

  test("moves cards in both directions within a pile", () => {
    const state = desk([filed("A.md"), filed("B.md"), filed("C.md")]);
    const right = moveCardWithinPile(state, "pile-1", 0, 2);
    assert.deepEqual(right.piles[0]?.cards.map((card) => card.cardRef), ["B.md", "C.md", "A.md"]);
    const left = moveCardWithinPile(right, "pile-1", 2, 0);
    assert.deepEqual(left.piles[0]?.cards.map((card) => card.cardRef), ["A.md", "B.md", "C.md"]);
  });

  test("browses a closed pile without changing its order", () => {
    const state = desk([filed("A.md"), filed("B.md"), filed("C.md")]);
    const top = (value: DeskState) => pileTopCard(value.piles[0]!)?.cardRef;
    const next = cyclePileTopCard(state, "pile-1", 1);
    assert.equal(top(next), "B.md");
    assert.equal(deskCardIsShown(next, "B.md"), true);
    assert.equal(deskCardIsShown(next, "A.md"), false);
    assert.equal(top(cyclePileTopCard(next, "pile-1", -1)), "A.md");
    assert.equal(top(cyclePileTopCard(state, "pile-1", -1)), "C.md");
    for (const value of [next, cyclePileTopCard(state, "pile-1", -1)]) {
      assert.equal(value.piles[0]?.cards, state.piles[0]?.cards);
    }
    const opened = setPileExpanded(next, "pile-1", true);
    assert.equal(deskCardIsShown(opened, "A.md"), true);
    assert.equal(top(setPileExpanded(opened, "pile-1", false)), "A.md");
    assert.equal(cyclePileTopCard(state, "missing", 1), state);
    const singleton = desk([filed("Only.md")]);
    assert.equal(cyclePileTopCard(singleton, "pile-1", 1), singleton);
  });

  test("moves cards between piles and removes an emptied source", () => {
    const state = desk([filed("A.md")], [filed("B.md")]);
    const next = moveCardBetweenPiles(state, "A.md", "pile-2", 0);
    assert.deepEqual(next.piles, [{
      id: "pile-2",
      cards: [filed("A.md"), filed("B.md")],
    }]);
    assert.equal(next.unfiledPileId, null);
  });

  test("puts a card beside another, in its own pile or a different one", () => {
    const start: DeskState = { ...desk(
      [filed("A.md"), filed("B.md"), filed("C.md")],
      [filed("D.md"), filed("E.md")],
    ), unfiledPileId: null };
    const order = (state: DeskState) => state.piles.map((pile) =>
      pileSequence(pile).map(({ cardRef }) => cardRef.replace(".md", "")).join(""));
    const place = (card: string, pile: string, neighbour: string, side: "before" | "after", state = start) =>
      placeCardBeside(state, `${card}.md`, pile, `${neighbour}.md`, side);
    assert.deepEqual(order(place("A", "pile-1", "B", "after")), ["BAC", "DE"]);
    assert.deepEqual(order(place("C", "pile-1", "A", "before")), ["CAB", "DE"]);
    assert.deepEqual(order(place("B", "pile-2", "D", "before")), ["AC", "BDE"]);
    assert.deepEqual(order(place("B", "pile-2", "D", "after")), ["AC", "DBE"]);
    // Where it already is, beside itself, and beside or in something that is gone.
    for (const [card, pile, neighbour, side] of [
      ["A", "pile-1", "B", "before"], ["B", "pile-1", "A", "after"], ["B", "pile-1", "B", "after"],
      ["A", "pile-2", "B", "after"], ["A", "gone", "B", "after"], ["X", "pile-1", "B", "after"],
    ] as const) {
      assert.equal(place(card, pile, neighbour, side), start, `${card} ${side} ${neighbour} in ${pile}`);
    }
  });

  test("a placed card keeps missing cards, names and the card a closed pile shows", () => {
    const start: DeskState = {
      piles: [
        { id: "a", cards: [filed("A.md")], name: "Draft" },
        { id: "b", cards: [filed("B.md"), filed("C.md")], top: "C.md", missing: [{ card: filed("M.md"), after: "B.md" }] },
        { id: "c", cards: [filed("D.md")] },
      ],
      expandedPileIds: [],
      unfiledPileId: null,
    };
    const order = (state: DeskState, id: string) => pileSequence(state.piles.find((pile) => pile.id === id)!)
      .map(({ cardRef }) => cardRef.replace(".md", "")).join("");
    const afterMissing = placeCardBeside(start, "A.md", "b", "M.md", "after");
    assert.equal(order(afterMissing, "b"), "BMAC");
    assert.equal(pileTopCard(afterMissing.piles[1]!)?.cardRef, "C.md");
    // A named pile stays when its last card leaves. Any other pile goes.
    assert.deepEqual(afterMissing.piles.map(({ id }) => id), ["a", "b", "c"]);
    const beforeMissing = placeCardBeside(start, "D.md", "b", "M.md", "before");
    assert.equal(order(beforeMissing, "b"), "BDMC");
    assert.deepEqual(beforeMissing.piles.map(({ id }) => id), ["a", "b"]);
    // Moving the card that a missing one follows leaves the missing one in place.
    assert.equal(order(placeCardBeside(start, "B.md", "b", "C.md", "after"), "b"), "MCB");
  });

  test("adds a filed card to an existing numbered pile without creating one", () => {
    const state = desk([filed("A.md")], [filed("B.md")]);
    const next = placeFiledCardInPileOrdinal(state, "C.md", 2);
    assert.deepEqual(next.piles.map((pile) => pile.cards), [
      [filed("A.md")],
      [filed("B.md"), filed("C.md")],
    ]);
    assert.equal(next.piles.length, 2);
  });

  test("moves a filed card to another numbered pile", () => {
    const state = desk([filed("A.md"), filed("B.md")], [filed("C.md")]);
    const next = placeFiledCardInPileOrdinal(state, "A.md", 2);
    assert.deepEqual(next.piles.map((pile) => pile.cards), [
      [filed("B.md")],
      [filed("C.md"), filed("A.md")],
    ]);
  });

  test("returns the same state when the card is already in the selected pile", () => {
    const state = desk([filed("A.md")], [filed("B.md")]);
    assert.equal(placeFiledCardInPileOrdinal(state, "B.md", 2), state);
  });

  test("rejects empty, zero, fractional, and nonexistent pile ordinals", () => {
    const state = desk([filed("A.md")], [filed("B.md")]);
    assert.equal(placeFiledCardInPileOrdinal(state, "C.md", 0), state);
    assert.equal(placeFiledCardInPileOrdinal(state, "C.md", -1), state);
    assert.equal(placeFiledCardInPileOrdinal(state, "C.md", 1.5), state);
    assert.equal(placeFiledCardInPileOrdinal(state, "C.md", 3), state);
    assert.equal(placeFiledCardInPileOrdinal(state, "", 1), state);
  });

  test("resolves pile ordinals from the current reordered pile sequence", () => {
    const state = reorderPiles(
      desk([filed("A.md")], [filed("B.md")], [filed("C.md")]),
      2,
      0,
    );
    assert.deepEqual(state.piles.map((pile) => pile.id), [
      "pile-3", "pile-1", "pile-2",
    ]);
    const next = placeFiledCardInPileOrdinal(state, "D.md", 1);
    assert.deepEqual(next.piles[0]?.cards, [filed("C.md"), filed("D.md")]);
  });

  test("splits a card into a new pile and maintains positions", () => {
    const state = desk([filed("A.md"), filed("B.md")], [filed("C.md")]);
    const next = splitCardIntoNewPile(state, "B.md", "split");
    assert.deepEqual(next.piles.map((pile) => [
      pile.id,
      pile.cards.map((card) => card.cardRef),
    ]), [
      ["pile-1", ["A.md"]],
      ["split", ["B.md"]],
      ["pile-2", ["C.md"]],
    ]);
    assert.deepEqual(cardPosition(next, "B.md"), {
      pileId: "split",
      pileIndex: 1,
      cardIndex: 0,
      pileSize: 1,
    });
  });

  test("merges piles by appending the source order and reorders piles", () => {
    let state = setPileExpanded(
      desk([filed("A.md")], [filed("B.md"), filed("C.md")], [filed("D.md")]),
      "pile-2",
      true,
    );
    state = setPileExpanded(state, "pile-3", true);
    const merged = mergePiles(state, "pile-2", "pile-1");
    assert.deepEqual(merged.piles[0]?.cards.map((card) => card.cardRef), [
      "A.md", "B.md", "C.md",
    ]);
    assert.deepEqual(merged.expandedPileIds, ["pile-1", "pile-3"]);
    const reordered = reorderPiles(merged, 1, 0);
    assert.deepEqual(reordered.piles.map((pile) => pile.id), ["pile-3", "pile-1"]);
  });

  test("moves piles to ordinal and same-state stacking boundaries", () => {
    let state = desk(
      [filed("A.md")],
      [filed("B.md")],
      [filed("C.md")],
      [filed("D.md")],
    );
    state = setPileExpanded(state, "pile-2", true);
    state = setPileExpanded(state, "pile-4", true);

    const front = movePileToOrdinalBoundary(state, "pile-2", "front");
    assert.deepEqual(front.piles.map((pile) => pile.id), [
      "pile-1", "pile-3", "pile-4", "pile-2",
    ]);
    assert.deepEqual(front.expandedPileIds, ["pile-2", "pile-4"]);
    assert.equal(cardPosition(front, "B.md")?.pileIndex, 3);

    const back = movePileToOrdinalBoundary(front, "pile-4", "back");
    assert.deepEqual(back.piles.map((pile) => pile.id), [
      "pile-4", "pile-1", "pile-3", "pile-2",
    ]);
    assert.deepEqual(back.expandedPileIds, ["pile-2", "pile-4"]);
    assert.equal(cardPosition(back, "D.md")?.pileIndex, 0);

    assert.equal(movePileToOrdinalBoundary(back, "pile-4", "back"), back);
    assert.equal(movePileToOrdinalBoundary(back, "pile-2", "front"), back);
    assert.equal(movePileToOrdinalBoundary(back, "missing", "front"), back);
  });

  test("moves a pile within the session workspace without disturbing its cards", () => {
    const state = desk([filed("A.md")], [filed("B.md"), filed("C.md")]);
    const next = setPilePosition(state, "pile-2", { x: 42.5, y: -18 });
    assert.deepEqual(next.piles[1], {
      id: "pile-2",
      cards: [filed("B.md"), filed("C.md")],
      position: { x: 42.5, y: -18 },
    });
    assert.deepEqual(next.piles[0], state.piles[0]);
    assert.equal(
      setPilePosition(next, "pile-2", { x: Number.NaN, y: 0 }),
      next,
    );
  });

  test("returns only filed cards from one pile or all piles", () => {
    const state = desk(
      [filed("A.md"), unfiled("U.md")],
      [filed("B.md")],
      [unfiled("V.md")],
    );
    const one = clearFiledCardsFromPile(state, "pile-1");
    assert.deepEqual(one.piles[0]?.cards.map((card) => card.cardRef), ["U.md"]);
    const all = clearFiledCardsFromDesk(state);
    assert.deepEqual(all.piles.map((pile) => pile.cards.map((card) => card.cardRef)), [
      ["U.md"],
      ["V.md"],
    ]);
    assert.equal(deskHasFiledCards(state), true);
    assert.equal(deskHasFiledCards(all), false);
  });

  test("follows exact and descendant renames and deletions", () => {
    const state = desk([
      filed("Folder/A.md"),
      unfiled("Folder/Nested/B.md"),
      filed("Elsewhere.md"),
    ]);
    const renamed = renameDeskPath(state, "Folder", "Cards");
    assert.deepEqual(renamed.piles[0]?.cards.map((card) => card.cardRef), [
      "Cards/A.md", "Cards/Nested/B.md", "Elsewhere.md",
    ]);
    const removed = removeDeskPath(renamed, "Cards/Nested");
    assert.deepEqual(removed.piles[0]?.cards.map((card) => card.cardRef), [
      "Cards/A.md", "Elsewhere.md",
    ]);
  });

  test("drops duplicate and newly filed cards, and keeps the place of missing ones", () => {
    const state: DeskState = {
      piles: [
        { id: "one", cards: [unfiled("U.md"), filed("A.md"), filed("Gone.md")] },
        { id: "two", cards: [filed("A.md")] },
      ],
      expandedPileIds: ["two"],
      unfiledPileId: "one",
    };
    const next = matchDeskCards(state, [filed("U.md"), filed("A.md")]);
    assert.deepEqual(next.piles, [{
      id: "one",
      cards: [filed("A.md")],
      missing: [{ card: filed("Gone.md"), after: "A.md" }],
    }]);
    assert.deepEqual(next.expandedPileIds, []);
  });

  test("adds newly discovered unfiled cards to the home pile without reordering it", () => {
    const state = reconcileDesk(EMPTY_DESK, [unfiled("Old.md", 1)], "home");
    const next = reconcileDesk(state, [
      unfiled("Newest.md", 3),
      unfiled("Middle.md", 2),
      unfiled("Old.md", 1),
    ], "unused");
    assert.deepEqual(next.piles[0]?.cards.map((card) => card.cardRef), [
      "Newest.md", "Middle.md", "Old.md",
    ]);
  });

  test("creates a new unfiled pile after the original has disappeared", () => {
    const withoutHome = removeCard(
      reconcileDesk(EMPTY_DESK, [unfiled("Old.md", 1)], "home"),
      "Old.md",
    );
    const next = reconcileDesk(withoutHome, [unfiled("New.md", 2)], "replacement");
    assert.deepEqual(next.piles, [{
      id: "replacement",
      cards: [{ cardRef: "New.md", kind: "unfiled" }],
    }]);
    assert.equal(next.unfiledPileId, "replacement");
  });

  test("restores missing cards to their places in whatever order notes arrive", () => {
    const refs = ["A.md", "B.md", "C.md", "D.md"];
    const complete = desk(refs.map(filed));
    const orders = permutations(refs);
    assert.equal(orders.length, 24);
    for (const order of orders) {
      let state = matchDeskCards(complete, []);
      assert.deepEqual(state.piles[0]?.cards, []);
      order.forEach((_ref, index) => {
        const available = order.slice(0, index + 1);
        state = matchDeskCards(state, available.map(filed));
        assert.deepEqual(
          state.piles[0]?.cards.map((card) => card.cardRef),
          refs.filter((ref) => available.includes(ref)),
        );
        assert.deepEqual(pileSequence(state.piles[0]), refs.map(filed));
      });
      assert.deepEqual(state.piles, complete.piles);
    }
  });

  test("keeps missing cards through moves, removals, renames and merges", () => {
    const state = matchDeskCards(
      desk(["A.md", "B.md", "C.md", "D.md"].map(filed), [filed("E.md")]),
      ["A.md", "C.md", "D.md", "E.md"].map(filed),
    );
    const refs = (value: DeskState, index = 0) =>
      pileSequence(value.piles[index]!).map((card) => card.cardRef);
    assert.deepEqual(refs(removeCard(state, "A.md")), ["B.md", "C.md", "D.md"]);
    assert.deepEqual(refs(moveCardWithinPile(state, "pile-1", 0, 2)), [
      "C.md", "D.md", "A.md", "B.md",
    ]);
    assert.deepEqual(refs(renameDeskPath(state, "B.md", "B2.md")), [
      "A.md", "B2.md", "C.md", "D.md",
    ]);
    assert.deepEqual(refs(renameDeskPath(state, "A.md", "A2.md")), [
      "A2.md", "B.md", "C.md", "D.md",
    ]);
    const merged = mergePiles(state, "pile-1", "pile-2");
    assert.deepEqual(refs(merged), ["E.md", "A.md", "B.md", "C.md", "D.md"]);
    assert.deepEqual(merged.piles[0]?.missing, [{ card: filed("B.md"), after: "A.md" }]);
    assert.deepEqual(refs(removeMissingCards(state, "pile-1")), ["A.md", "C.md", "D.md"]);
    assert.deepEqual(refs(removeDeskPath(state, "B.md")), ["A.md", "C.md", "D.md"]);
    assert.deepEqual(clearFiledCardsFromDesk(state).piles, []);
  });

  test("a card found in another pile is not restored twice", () => {
    let state = matchDeskCards(desk([filed("A.md"), filed("B.md")]), [filed("A.md")]);
    state = createPile(state, "other", [filed("B.md")]);
    const next = matchDeskCards(state, [filed("A.md"), filed("B.md")]);
    assert.deepEqual(next.piles.map((pile) => pile.cards), [
      [filed("A.md")],
      [filed("B.md")],
    ]);
  });

  test("names piles, and keeps named piles when they are empty", () => {
    let state = createNamedPile(EMPTY_DESK, "draft", "  Draft  ", { x: 4, y: 5 });
    assert.deepEqual(state.piles, [
      { id: "draft", name: "Draft", cards: [], position: { x: 4, y: 5 } },
    ]);
    assert.equal(createNamedPile(state, "blank", " "), state);
    assert.equal(createNamedPile(state, "draft", "Again"), state);
    state = addUniqueCardToPile(state, "draft", filed("A.md"));
    state = removeCard(state, "A.md");
    assert.equal(state.piles[0]?.name, "Draft");
    assert.equal(setPileExpanded(state, "draft", true), state);
    state = namePile(state, "draft", "Chapter");
    assert.equal(pileLabel(state, "draft", "Inbox"), "Chapter");
    assert.equal(namePile(state, "draft", "  "), state);
    assert.deepEqual(namePile(state, "draft", null).piles, []);
  });

  test("does not name the Unfiled pile", () => {
    const state = desk([unfiled("U.md")], [filed("A.md")]);
    assert.equal(namePile(state, "pile-1", "Draft"), state);
    assert.equal(pileLabel(state, "pile-1", "Inbox"), "Inbox");
    assert.equal(pileLabel(state, "pile-2", "Inbox"), "Pile 2");
  });

  test("filing keeps a card in a named pile only", () => {
    let state = desk([unfiled("U.md")], [filed("A.md"), unfiled("V.md"), filed("B.md")]);
    state = namePile(state, "pile-2", "Draft");
    const next = fileDeskCard(fileDeskCard(state, "V.md"), "U.md");
    assert.deepEqual(next.piles, [{
      id: "pile-2",
      name: "Draft",
      cards: [filed("A.md"), filed("V.md"), filed("B.md")],
    }]);
    const elsewhere = matchDeskCards(state, ["U.md", "A.md", "V.md", "B.md"].map(filed));
    assert.deepEqual(elsewhere.piles, next.piles);
    assert.equal(fileDeskCard(state, "Other.md"), state);
  });

  test("merging keeps a name unless the target has its own or is Unfiled", () => {
    let state = desk([unfiled("U.md")], [filed("A.md")], [filed("B.md")], [filed("C.md")]);
    state = namePile(state, "pile-2", "One");
    state = namePile(state, "pile-3", "Two");
    assert.equal(mergeLosesName(state, "pile-2", "pile-3"), true);
    assert.equal(mergeLosesName(state, "pile-2", "pile-1"), true);
    assert.equal(mergeLosesName(state, "pile-2", "pile-4"), false);
    assert.equal(mergeLosesName(state, "pile-4", "pile-2"), false);
    assert.equal(mergeLosesName(state, "pile-2", "pile-2"), false);
    assert.equal(pileLabel(mergePiles(state, "pile-2", "pile-4"), "pile-4", "Inbox"), "One");
    assert.equal(pileLabel(mergePiles(state, "pile-2", "pile-3"), "pile-3", "Inbox"), "Two");
    assert.equal(pileLabel(mergePiles(state, "pile-2", "pile-1"), "pile-1", "Inbox"), "Inbox");
  });

  test("a new unfiled card is shown first even after browsing the pile", () => {
    let state = reconcileDesk(EMPTY_DESK, [unfiled("A.md", 1), unfiled("B.md", 2)], "home");
    state = cyclePileTopCard(state, "home", 1);
    const next = reconcileDesk(state, [
      unfiled("A.md", 1), unfiled("B.md", 2), unfiled("C.md", 3),
    ], "unused");
    assert.equal(pileTopCard(next.piles[0]!)?.cardRef, "C.md");
  });

  test("calculates insertion gaps from item centres", () => {
    assert.equal(insertionIndexForPoint(5, [10, 20, 30]), 0);
    assert.equal(insertionIndexForPoint(15, [10, 20, 30]), 1);
    assert.equal(insertionIndexForPoint(35, [10, 20, 30]), 3);
  });

  test("gives stacked cards stable, bounded, varied visual jitter", () => {
    const first = deskStackJitter("Cards/A.md", 2);
    assert.deepEqual(deskStackJitter("Cards/A.md", 2), first);
    assert.notDeepEqual(deskStackJitter("Cards/B.md", 2), first);
    assert.ok(first.rotationDegrees >= -2 && first.rotationDegrees <= 2);
    assert.ok(first.offsetX >= -4 && first.offsetX <= 4);
    assert.ok(first.offsetY >= 3 && first.offsetY <= 5);
  });
});
