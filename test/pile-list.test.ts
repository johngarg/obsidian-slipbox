import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { resolveDeskPlaceDrop, resolvePileListDrop } from "../src/desk-drop.js";
import type { DeskPile, DeskState } from "../src/desk-state.js";
import { movePileBeside } from "../src/desk-state.js";
import { pileListAtPoint } from "../src/pile-list-drop.js";
import { adjacentPileRow, pileCardDropTarget, pileRowDropTarget, pileRows } from "../src/pile-list.js";
import { panToRevealPile } from "../src/workspace-layout.js";

const card = (cardRef: string, kind: "filed" | "unfiled" = "filed") => ({ cardRef, kind });
const pile = (id: string, paths: string[], more: Partial<DeskPile> = {}): DeskPile => ({
  id, cards: paths.map((path) => card(path)), ...more,
});
const desk = (piles: DeskPile[], unfiledPileId: string | null = null): DeskState => ({
  piles, expandedPileIds: [], unfiledPileId,
});
const text = {
  unfiledLabel: "Inbox",
  address: (path: string) => path.startsWith("U") ? undefined : path.toLowerCase(),
  title: (path: string) => `Title of ${path}`,
};
const ids = (state: DeskState) => state.piles.map(({ id }) => id).join("");

describe("pileRows", () => {
  test("shows Unfiled first and keeps every pile's own number", () => {
    const rows = pileRows(desk([
      pile("a", ["A1", "A2"]),
      pile("u", ["U1", "U2"]),
      pile("d", ["D1"], { name: "Draft" }),
    ], "u"), text);
    assert.deepEqual(rows.map(({ id, number, label, count, detail }) =>
      [id, number, label, count, detail]), [
      ["u", 2, "Inbox", 2, "Title of U1"],
      ["a", 1, "Pile 1", 2, "a1 · a2"],
      ["d", 3, "Draft", 1, "d1"],
    ]);
    assert.deepEqual(rows.map(({ named, unfiled }) => [named, unfiled]), [
      [false, true], [false, false], [true, false],
    ]);
  });

  test("uses the visible card's title when no card has an address", () => {
    const [row] = pileRows(desk([pile("a", ["U1", "U2"], { top: "U2" })]), text);
    assert.equal(row?.detail, "Title of U2");
  });

  test("describes empty piles, missing notes and very large piles", () => {
    const missing = [{ card: card("X"), after: null }];
    const rows = pileRows(desk([
      pile("a", [], { name: "Empty one" }),
      pile("b", [], { name: "Waiting", missing }),
      pile("c", ["C1"], { missing: [...missing, { card: card("Y"), after: null }] }),
      pile("d", Array.from({ length: 300 }, (_, index) => `D${index}`)),
    ]), text);
    assert.deepEqual(rows.slice(0, 3).map(({ detail }) => detail), [
      "Empty", "1 note not found", "2 notes not found · c1",
    ]);
    assert.equal(rows[3]?.count, 300);
    assert.equal(rows[3]?.detail.split(" · ").length, 12);
  });

  test("lists the cards of chosen piles in order, keeping the place of missing notes", () => {
    const rows = pileRows(desk([
      pile("a", ["A1", "U1", "A3"], { top: "A3", missing: [{ card: card("A2"), after: "A1" }] }),
      pile("b", ["B1"]),
      pile("c", [], { name: "Empty" }),
    ]), text, new Set(["a", "c", "gone"]));
    assert.deepEqual(rows[0]?.cards?.map(({ path, address, missing }) => [path, address, missing]), [
      ["A1", "a1", false], ["A2", "a2", true], ["U1", undefined, false], ["A3", "a3", false],
    ]);
    assert.equal(rows[0]?.cards?.[2]?.title, "Title of U1");
    assert.equal(rows[1]?.cards, undefined);
    assert.deepEqual(rows[2]?.cards, []);
  });
});

describe("reordering", () => {
  test("a pile lands beside its neighbour in either direction", () => {
    const state = desk(["a", "b", "c", "d"].map((id) => pile(id, [id])));
    assert.equal(ids(movePileBeside(state, "a", "c", "before")), "bacd");
    assert.equal(ids(movePileBeside(state, "a", "c", "after")), "bcad");
    assert.equal(ids(movePileBeside(state, "d", "b", "before")), "adbc");
    assert.equal(ids(movePileBeside(state, "d", "b", "after")), "abdc");
    for (const [id, neighbour, side] of [
      ["a", "a", "after"], ["a", "b", "before"], ["b", "a", "after"],
      ["a", "gone", "after"], ["gone", "a", "after"],
    ] as const) {
      assert.equal(movePileBeside(state, id, neighbour, side), state);
    }
  });

  test("moving up and down follows the list wherever Unfiled lies", () => {
    for (const order of ["uabc", "aubc", "abuc", "abcu"]) {
      const start = desk([...order].map((id) => pile(id, [id])), "u");
      const listed = (state: DeskState) => pileRows(state, text).map(({ id }) => id).join("");
      const move = (state: DeskState, id: string, direction: -1 | 1) => {
        const neighbour = adjacentPileRow(pileRows(state, text), id, direction);
        assert.ok(neighbour);
        return movePileBeside(state, id, neighbour.id, neighbour.side);
      };
      assert.equal(listed(start), "uabc");
      assert.equal(listed(move(start, "a", 1)), "ubac", order);
      assert.equal(listed(move(start, "c", -1)), "uacb", order);
      const rows = pileRows(start, text);
      assert.equal(adjacentPileRow(rows, "a", -1), null);
      assert.equal(adjacentPileRow(rows, "c", 1), null);
      assert.equal(adjacentPileRow(rows, "u", 1), null);
    }
  });

  test("a dragged row lands before the next middle, or after the last row", () => {
    const rows = [{ id: "a", middle: 10 }, { id: "b", middle: 30 }, { id: "c", middle: 50 }];
    assert.deepEqual(pileRowDropTarget(5, rows, "b"), { id: "a", side: "before" });
    assert.deepEqual(pileRowDropTarget(15, rows, "c"), { id: "b", side: "before" });
    assert.deepEqual(pileRowDropTarget(55, rows, "a"), { id: "c", side: "after" });
    assert.equal(pileRowDropTarget(5, [], "a"), null);
    assert.equal(pileRowDropTarget(15, rows, "b"), null);
    assert.equal(pileRowDropTarget(35, rows, "b"), null);
    assert.equal(pileRowDropTarget(55, rows, "c"), null);
  });
});

describe("pileCardDropTarget", () => {
  // A listed pile of two cards, a closed pile, a listed empty pile.
  const piles = [
    { id: "a", top: 0, rowBottom: 40, bottom: 80, cards: [{ path: "A1", middle: 50 }, { path: "A2", middle: 70 }] },
    { id: "b", top: 84, rowBottom: 124, bottom: 124, cards: [] },
    { id: "c", top: 128, rowBottom: 168, bottom: 168, cards: [] },
  ];
  const at = (y: number) => {
    const drop = pileCardDropTarget(y, piles);
    return drop === null ? null : [drop.pileId, drop.beside?.side, drop.beside?.path].filter(Boolean).join(" ");
  };

  test("a card lands between listed cards, or at the end of the pile whose row it is on", () => {
    assert.deepEqual([20, 45, 60, 75, 82, 100, 126, 150].map(at), [
      "a", "a before A1", "a before A2", "a after A2", "a after A2", "b", "b", "c",
    ]);
  });

  test("nothing happens above the first pile, below the last, or without piles", () => {
    assert.deepEqual([at(-1), at(169), pileCardDropTarget(10, [])], [null, null, null]);
  });
});

describe("resolvePileListDrop", () => {
  const state = desk([pile("a", ["A", "B"]), pile("b", ["C"], { name: "Draft" })]);
  const cards = (next: DeskState | undefined) => next?.piles.map((p) => p.cards.map((c) => c.cardRef));

  test("adds a new card and moves one from another pile to the end", () => {
    const added = resolvePileListDrop(state, "N", { pileId: "a" });
    assert.deepEqual(cards(added?.state), [["A", "B", "N"], ["C"]]);
    // The pile is closed, so focus stays on the card it shows.
    assert.equal(added?.focusPath, "A");
    const moved = resolvePileListDrop(state, "A", { pileId: "b" });
    assert.deepEqual(cards(moved?.state), [["B"], ["C", "A"]]);
    const open = resolvePileListDrop({ ...state, expandedPileIds: ["b"] }, "A", { pileId: "b" });
    assert.equal(open?.focusPath, "A");
  });

  test("puts a new card, or one from any pile, beside a listed card", () => {
    const beside = (path: string, side: "before" | "after") => ({ beside: { path, side } });
    const first = resolvePileListDrop(state, "N", { pileId: "a", ...beside("A", "before") });
    assert.deepEqual(cards(first?.state), [["N", "A", "B"], ["C"]]);
    assert.deepEqual(first?.state.piles[0]?.cards[0], card("N"));
    // The new card is now the one that the closed pile shows.
    assert.equal(first?.focusPath, "N");
    const middle = resolvePileListDrop(state, "N", { pileId: "a", ...beside("A", "after") });
    assert.deepEqual(cards(middle?.state), [["A", "N", "B"], ["C"]]);
    assert.equal(middle?.focusPath, "A");
    assert.deepEqual(cards(resolvePileListDrop(state, "C", { pileId: "a", ...beside("B", "before") })?.state), [["A", "C", "B"], []]);
    assert.deepEqual(cards(resolvePileListDrop(state, "B", { pileId: "a", ...beside("A", "before") })?.state), [["B", "A"], ["C"]]);
    // A card whose note has just returned is no longer kept as missing.
    const waiting = desk([pile("a", ["A"], { missing: [{ card: card("N"), after: "A" }] })]);
    const back = resolvePileListDrop(waiting, "N", { pileId: "a", ...beside("A", "before") });
    assert.deepEqual(back?.state.piles, [pile("a", ["N", "A"])]);
  });

  test("does nothing for the card's own row, its present place or a pile that is gone", () => {
    for (const [path, pileId, neighbour] of [["A", "a"], ["A", "gone"], ["N", "gone"], ["A", "a", "B"], ["N", "gone", "B"]] as const) {
      const beside = neighbour === undefined ? {} : { beside: { path: neighbour, side: "before" as const } };
      assert.equal(resolvePileListDrop(state, path, { pileId, ...beside }), null);
    }
  });

  test("only the topmost element can be the target", () => {
    const list = {} as HTMLElement;
    const inList = { closest: () => list } as unknown as Element;
    const cover = { closest: () => null } as unknown as Element;
    assert.equal(pileListAtPoint([inList]), list);
    assert.equal(pileListAtPoint([cover, inList]), null);
    assert.equal(pileListAtPoint([]), null);
  });
});

describe("resolveDeskPlaceDrop", () => {
  const state = desk([pile("a", ["A", "B"]), pile("b", ["C"], { name: "Draft" })]);
  const position = { x: 40, y: -30 };

  test("starts a pile at a free place, and keeps an emptied named pile", () => {
    const split = resolveDeskPlaceDrop(state, "A", { position }, "new");
    assert.deepEqual(split?.state.piles, [pile("a", ["B"]), pile("new", ["A"], { position }), pile("b", ["C"], { name: "Draft" })]);
    assert.deepEqual([split?.focusPath, split?.pileId], ["A", "new"]);
    const named = resolveDeskPlaceDrop(state, "C", { position }, "new");
    assert.deepEqual(named?.state.piles.slice(1), [pile("b", [], { name: "Draft" }), pile("new", ["C"], { position })]);
  });

  test("uses a place in a pile as the sidebar does, and ignores a card that left", () => {
    const place = { pileId: "a", beside: { path: "B", side: "before" as const } };
    assert.deepEqual(resolveDeskPlaceDrop(state, "C", place, "new"), resolvePileListDrop(state, "C", place));
    assert.equal(resolveDeskPlaceDrop(state, "X", { position }, "new"), null);
  });
});

describe("panToRevealPile", () => {
  const workspace = { left: 100, top: 50, width: 1000, height: 800 };
  const at = (left: number, top: number, width = 300, height = 200) =>
    panToRevealPile({ left, top, width, height }, workspace);

  test("leaves a visible pile alone and moves only the axis that needs it", () => {
    assert.deepEqual(at(400, 300), { x: 0, y: 0 });
    assert.deepEqual(at(5000, 300), { x: -4550, y: 0 });
    assert.deepEqual(at(400, -900), { x: 0, y: 1250 });
    // Touching the edge hides the pile's name.
    assert.deepEqual(at(400, 50), { x: 0, y: 300 });
  });

  test("shows the start of a pile that is larger than the workspace", () => {
    assert.deepEqual(at(-2000, 300, 3000), { x: 2132, y: 0 });
    assert.deepEqual(at(132, 300, 3000), { x: 0, y: 0 });
  });
});
