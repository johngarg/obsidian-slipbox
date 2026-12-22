import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  DeckViewport,
  type DeckViewportCards,
} from "../src/deck-viewport.js";

import { deckRenderedIndices } from "../src/deck-render-window.js";
import type { DeckGeometry } from "../src/deck-motion.js";
function geometry(anchorIndex: number, spread = 1): DeckGeometry {
  return { anchorIndex, viewportPosition: anchorIndex, spread, cardWidth: 100, cardHeight: 100,
    orientation: "horizontal", model: "fan", splay: 0, fadeStrength: 1, paneExtent: 100, anchorCoordinate: 50, panOffset: 0 };
}

function cards(...paths: string[]): DeckViewportCards {
  return paths.map((path) => ({ path }));
}

const TEN_CARDS = cards(
  "0.md",
  "1.md",
  "2.md",
  "3.md",
  "4.md",
  "5.md",
  "6.md",
  "7.md",
  "8.md",
  "9.md",
);

describe("DeckViewport", () => {
  test("starts empty, reconciles to the first card, and resets", () => {
    const viewport = new DeckViewport();
    assert.deepEqual(viewport.snapshot, {
      anchorPath: null,
      anchorOffset: 0,
      positionModeOverride: null,
      horizontalPositionModeOverride: null,
      renderedWindow: null,
    });

    assert.equal(viewport.reconcile(cards(), false), false);
    assert.equal(viewport.reconcile(TEN_CARDS, false), true);
    assert.equal(viewport.anchorPath, "0.md");
    assert.equal(viewport.position(TEN_CARDS), 0);

    viewport.setPositionMode("bottom");
    assert.equal(viewport.snapshot.positionModeOverride, "bottom");
    viewport.recordRenderedWindow(deckRenderedIndices(TEN_CARDS.length, geometry(0)));
    viewport.reset();
    assert.deepEqual(viewport.snapshot, {
      anchorPath: null,
      anchorOffset: 0,
      positionModeOverride: null,
      horizontalPositionModeOverride: null,
      renderedWindow: null,
    });
  });

  test("navigates to available cards and rejects missing paths", () => {
    const viewport = new DeckViewport();
    viewport.reconcile(TEN_CARDS, false);

    assert.equal(viewport.navigate("4.md", TEN_CARDS), true);
    assert.equal(viewport.anchorPath, "4.md");
    assert.equal(viewport.position(TEN_CARDS), 4);
    assert.equal(viewport.navigate("missing.md", TEN_CARDS), false);
    assert.equal(viewport.anchorPath, "4.md");
  });

  test("selects another anchor without moving the physical viewport", () => {
    const viewport = new DeckViewport();
    viewport.navigate("4.md", TEN_CARDS);
    viewport.placeAt(2.75, TEN_CARDS);

    assert.equal(viewport.selectWithoutMoving("2.md", TEN_CARDS), true);
    assert.equal(viewport.anchorPath, "2.md");
    assert.equal(viewport.position(TEN_CARDS), 2.75);
    assert.equal(viewport.snapshot.anchorOffset, 0.75);
  });

  test("moves the anchor discretely, clamps boundaries, then centres", () => {
    const viewport = new DeckViewport();
    viewport.navigate("4.md", TEN_CARDS);
    viewport.placeAt(3.5, TEN_CARDS);

    assert.equal(viewport.moveBy(2, TEN_CARDS), true);
    assert.equal(viewport.anchorPath, "6.md");
    assert.equal(viewport.position(TEN_CARDS), 3.5);
    viewport.placeAt(6, TEN_CARDS);
    assert.equal(viewport.position(TEN_CARDS), 6);

    assert.equal(viewport.moveBy(20, TEN_CARDS), true);
    assert.equal(viewport.anchorPath, "9.md");
    assert.equal(viewport.moveBy(1, TEN_CARDS), false);
    assert.equal(viewport.anchorPath, "9.md");
  });

  test("pans continuously with clamping and anchor hysteresis", () => {
    const viewport = new DeckViewport();
    viewport.navigate("0.md", TEN_CARDS);

    assert.equal(viewport.panTo(0.55, TEN_CARDS), false);
    assert.equal(viewport.anchorPath, "0.md");
    assert.equal(viewport.panTo(0.57, TEN_CARDS), true);
    assert.equal(viewport.anchorPath, "1.md");
    assert.equal(viewport.panTo(0.45, TEN_CARDS), false);
    assert.equal(viewport.anchorPath, "1.md");
    assert.equal(viewport.panTo(0.43, TEN_CARDS), true);
    assert.equal(viewport.anchorPath, "0.md");

    assert.equal(viewport.panTo(7.8, TEN_CARDS), true);
    assert.equal(viewport.anchorPath, "8.md");
    viewport.panTo(40, TEN_CARDS);
    assert.equal(viewport.anchorPath, "9.md");
    assert.equal(viewport.position(TEN_CARDS), 9);
  });

  test("places animation frames without changing the anchor", () => {
    const viewport = new DeckViewport();
    viewport.navigate("6.md", TEN_CARDS);

    viewport.placeAt(3.25, TEN_CARDS);
    assert.equal(viewport.anchorPath, "6.md");
    assert.equal(viewport.position(TEN_CARDS), 3.25);
    viewport.placeAt(-10, TEN_CARDS);
    assert.equal(viewport.anchorPath, "6.md");
    assert.equal(viewport.position(TEN_CARDS), 0);
  });

  test("preserves ordinary refreshes and resets ordering changes", () => {
    const viewport = new DeckViewport();
    viewport.navigate("4.md", TEN_CARDS);
    viewport.placeAt(4.75, TEN_CARDS);
    const inserted = cards(
      "new.md",
      ...TEN_CARDS.map((card) => card.path),
    );

    assert.equal(viewport.reconcile(inserted, false), false);
    assert.equal(viewport.anchorPath, "4.md");
    assert.equal(viewport.position(inserted), 5.75);
    viewport.reconcile(inserted, true);
    assert.equal(viewport.position(inserted), 5);

    const withoutAnchor = cards("7.md", "8.md");
    assert.equal(viewport.reconcile(withoutAnchor, false), true);
    assert.equal(viewport.anchorPath, "7.md");
    assert.equal(viewport.position(withoutAnchor), 0);
    assert.equal(viewport.reconcile(cards(), false), true);
    assert.equal(viewport.anchorPath, null);

    viewport.navigate("4.md", TEN_CARDS);
    viewport.selectWithoutMoving("0.md", TEN_CARDS);
    const shortened = cards("0.md", "1.md");
    viewport.reconcile(shortened, false);
    assert.equal(viewport.anchorPath, "0.md");
    assert.equal(viewport.position(shortened), 1);
  });

  test("follows renames and clears an anchor affected by deletion", () => {
    const viewport = new DeckViewport();
    const original = cards("Cards/one.md", "Cards/two.md");
    viewport.navigate("Cards/one.md", original);

    assert.equal(viewport.renamePath("Other", "Archive"), false);
    assert.equal(
      viewport.renamePath("Cards/one.md", "Cards/renamed.md"),
      true,
    );
    assert.equal(viewport.anchorPath, "Cards/renamed.md");
    assert.equal(viewport.renamePath("Cards", "Archive"), true);
    assert.equal(viewport.anchorPath, "Archive/renamed.md");
    assert.equal(viewport.deletePath("Other"), false);
    assert.equal(viewport.deletePath("Archive"), true);
    assert.equal(viewport.anchorPath, null);
    assert.equal(viewport.snapshot.anchorOffset, 0);
  });

  test("records bounded render windows for varied card spreads", () => {
    const paths = Array.from({ length: 24 }, (_, index) => `${index}.md`);
    const deck = cards(...paths);
    const viewport = new DeckViewport();
    viewport.navigate("10.md", deck);

    assert.deepEqual(viewport.recordRenderedWindow(deckRenderedIndices(deck.length, geometry(Number(viewport.anchorPath?.split(".")[0])))), {
      start: 7,
      end: 13,
    });
    assert.deepEqual(viewport.recordRenderedWindow(deckRenderedIndices(deck.length, geometry(10, 0.2))), {
      start: 3,
      end: 17,
    });
    assert.deepEqual(viewport.recordRenderedWindow(deckRenderedIndices(deck.length, geometry(10, 0.05))), {
      start: 0,
      end: 23,
    });

    viewport.navigate("0.md", deck);
    assert.deepEqual(viewport.recordRenderedWindow(deckRenderedIndices(deck.length, geometry(Number(viewport.anchorPath?.split(".")[0])))), {
      start: 0,
      end: 3,
    });
    viewport.navigate("23.md", deck);
    assert.deepEqual(viewport.recordRenderedWindow(deckRenderedIndices(deck.length, geometry(Number(viewport.anchorPath?.split(".")[0])))), {
      start: 20,
      end: 23,
    });
  });
});


describe("DeckViewport path lookup", () => {
  test("selects an exact duplicate-address path and keeps a separate anchor in the map range", () => {
    const deck = [{ path: "a.md", address: "2" }, { path: "b.md", address: "2" }];
    const viewport = new DeckViewport((path) => path === "b.md" ? 1 : 0);
    assert.ok(viewport.navigate("b.md", deck));
    assert.equal(viewport.anchorPath, "b.md");
    for (const orientation of ["horizontal", "vertical"] as const) {
      const indices = deckRenderedIndices(200, { ...geometry(1), orientation, viewportPosition: 150 });
      assert.equal(indices[0], 1);
      assert.ok(indices[1]! > 100);
      assert.deepEqual(viewport.recordRenderedWindow(indices), { start: 1, end: indices.at(-1) });
    }
  });

  test("reuses known indices through continuous and discrete navigation", () => {
    const deck = Array.from({ length: 10000 }, (_, index) => ({ path: `${index}.md` }));
    let scans = 0;
    const findIndex = deck.findIndex.bind(deck);
    deck.findIndex = (predicate, thisArg) => {
      scans++;
      return findIndex(predicate, thisArg);
    };
    const indices = new Map(deck.map(({ path }, index) => [path, index]));
    const viewport = new DeckViewport((path) => indices.get(path) ?? -1);
    viewport.navigate("9000.md", deck);
    for (let step = 0; step < 1000; step++) {
      viewport.panTo(viewport.position(deck) + (step < 500 ? 0.1 : -0.1), deck);
      viewport.placeAt(viewport.position(deck), deck);
      viewport.recordRenderedWindow(deckRenderedIndices(deck.length, geometry(viewport.position(deck))));
    }
    assert.ok(Math.abs(viewport.position(deck) - 9000) < 1e-6);
    viewport.moveBy(2, deck);
    viewport.placeAt(9002, deck);
    assert.equal(viewport.position(deck), 9002);
    assert.equal(scans, 0);
  });

  test("resolves new snapshot order and path changes without stale indices", () => {
    const viewport = new DeckViewport();
    const original = cards("a.md", "b.md", "c.md");
    viewport.navigate("b.md", original);
    assert.equal(viewport.position(original), 1);
    const reordered = cards("c.md", "a.md", "b.md");
    assert.equal(viewport.position(reordered), 2);
    assert.equal(viewport.position(original), 1);
    viewport.renamePath("b.md", "renamed.md");
    assert.equal(viewport.position(original), 0);
    const renamed = cards("renamed.md", "a.md", "c.md");
    assert.equal(viewport.position(renamed), 0);
    viewport.deletePath("renamed.md");
    viewport.reconcile(reordered, false);
    assert.equal(viewport.anchorPath, "c.md");
    assert.equal(viewport.position(reordered), 0);
    viewport.reset();
    viewport.reconcile(original, false);
    assert.equal(viewport.anchorPath, "a.md");
    assert.equal(viewport.position(original), 0);
    viewport.reconcile([], false);
    assert.equal(viewport.anchorPath, null);
  });
});


test("position overrides compose independently and centred resets both", () => {
  const viewport = new DeckViewport();
  viewport.setPositionMode("top");
  viewport.setPositionMode("left");
  assert.equal(viewport.positionModeOverride, "top");
  assert.equal(viewport.horizontalPositionModeOverride, "left");
  viewport.setPositionMode("right");
  viewport.setPositionMode("bottom");
  assert.equal(viewport.horizontalPositionModeOverride, "right");
  assert.equal(viewport.positionModeOverride, "bottom");
  viewport.setPositionMode("centered");
  assert.equal(viewport.positionModeOverride, "centered");
  assert.equal(viewport.horizontalPositionModeOverride, "centered");
  viewport.reset();
  assert.equal(viewport.positionModeOverride, null);
  assert.equal(viewport.horizontalPositionModeOverride, null);
});
