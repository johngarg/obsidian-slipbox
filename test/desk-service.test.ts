import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TFile } from "obsidian";

import type { CardIndexRuntime } from "../src/card-index-runtime.js";
import type { VaultCardIndex } from "../src/card-index.js";
import { DeskService } from "../src/desk-service.js";
import {
  createPile,
  cyclePileTopCard,
  EMPTY_DESK,
  pileTopCard,
  setPilePosition,
} from "../src/desk-state.js";
import { deskNeedsSaving, saveDesk, type SavedDesk } from "../src/desk-storage.js";

const FILE = { path: "A.md" } as TFile;
const SNAPSHOT = { filed: [], unfiled: [] } as unknown as VaultCardIndex;

function vault(filed: readonly string[], unfiled: readonly string[]): VaultCardIndex {
  const file = (path: string, mtime: number) => ({ path, stat: { mtime } });
  return {
    filed: filed.map((path, index) => ({ path, file: file(path, index) })),
    unfiled: unfiled.map(file),
  } as unknown as VaultCardIndex;
}

function subject(available = true, saved: SavedDesk | null = null) {
  const notices: string[] = [];
  let changes = 0;
  let publications = 0;
  const runtime = {
    index: {
      isCurrentFiledCard: () => available,
    },
    queue() {},
    ensureCurrent: async (apply: (value: VaultCardIndex) => void) => {
      apply(SNAPSHOT);
      publications += 1;
    },
  } as unknown as CardIndexRuntime;
  const service = new DeskService({
    indexRuntime: runtime,
    refreshViews: () => { publications += 1; return Promise.resolve(); },
    changed: () => { changes += 1; },
    notify: (message) => notices.push(message),
  }, saved);
  return {
    service,
    notices,
    publications: () => publications,
    changes: () => changes,
  };
}

describe("DeskService", () => {
  test("initializes missing positions atomically and coalesces publication after layout", async () => {
    const { service, publications } = subject();
    let state = createPile(EMPTY_DESK, "a", [{cardRef:"A.md",kind:"filed"}]);
    state = createPile(state, "b", [{cardRef:"B.md",kind:"filed"}]);
    await service.replace(state);
    service.initializePilePositions(new Map([["a", {x:12.25,y:-40.5}]]));
    service.initializePilePositions(new Map([["b", {x:8,y:10}]]));
    assert.equal(publications(), 1);
    assert.deepEqual(service.snapshot.piles.map(pile=>pile.position), [{x:12.25,y:-40.5},{x:8,y:10}]);
    await Promise.resolve();
    assert.equal(publications(), 2);
    const initialized = service.snapshot;
    service.initializePilePositions(new Map([["a", {x:999,y:999}], ["missing", {x:0,y:0}]]));
    assert.equal(service.snapshot, initialized);
    await Promise.resolve();
    assert.equal(publications(), 2);
  });

  test("moves a card one place within its pile, and not past either end", async () => {
    const { service, changes } = subject();
    await service.replace(createPile(EMPTY_DESK, "a", ["A.md", "B.md"].map((cardRef) =>
      ({ cardRef, kind: "filed" as const }))));
    const before = changes();
    for (const [path, delta] of [["A.md", -1], ["B.md", 1], ["gone.md", 1]] as const) {
      await service.moveCardBy(path, delta);
    }
    assert.equal(changes(), before);
    await service.moveCardBy("B.md", -1);
    assert.deepEqual(service.pathsInPile("a"), ["B.md", "A.md"]);
    assert.equal(changes(), before + 1);
  });

  test("rejects stale/deleted and invalid positions without publishing", async () => {
    const { service, publications } = subject();
    await service.replace(createPile(EMPTY_DESK, "a", [{cardRef:"A.md",kind:"filed"}]));
    const initial = service.snapshot;
    service.initializePilePositions(new Map([["a", {x:NaN,y:1}]]));
    assert.equal(service.snapshot, initial);
    service.forgetPath("A.md");
    const removed = service.snapshot;
    service.initializePilePositions(new Map([["a", {x:10,y:20}]]));
    assert.equal(service.snapshot, removed);
    await Promise.resolve();
    assert.equal(publications(), 1);
  });

  test("coordinates one view publication before pulling a card", async () => {
    const { service, publications } = subject();
    await service.toggleFile(FILE);
    assert.equal(service.contains(FILE.path), true);
    assert.equal(publications(), 1);
  });

  test("rejects unavailable cards after the coordinated refresh", async () => {
    const { service, notices } = subject(false);
    await service.toggleFile(FILE);
    assert.equal(service.contains(FILE.path), false);
    assert.deepEqual(notices, ["Only an available filed card can be pulled out."]);
  });

  test("owns replacement, pile IDs, paths, rename, and deletion", async () => {
    const { service, publications } = subject();
    const id = service.createPileId();
    await service.replace(createPile(EMPTY_DESK, id, [
      { cardRef: "Folder/A.md", kind: "filed" },
    ]));
    assert.deepEqual(service.pathsInPile(id), ["Folder/A.md"]);
    service.renamePath("Folder", "Archive");
    assert.deepEqual(service.pathsInPile(id), ["Archive/A.md"]);
    service.forgetPath("Archive");
    assert.deepEqual(service.pathsInPile(id), []);
    assert.equal(publications(), 1);
    assert.notEqual(service.createPileId(), service.createPileId());
  });

  test("saves what the user arranges and nothing else", async () => {
    const { service, changes } = subject();
    const steps: [string, boolean, () => unknown][] = [
      ["finding unfiled notes", false, () => service.reconcile(vault(["A.md"], ["U.md", "V.md"]))],
      ["automatic positions", false, () => service.initializePilePositions(
        new Map([[service.snapshot.piles[0]!.id, { x: 1, y: 2 }]]),
      )],
      ["opening a pile", false, () => service.setPileExpanded(service.snapshot.piles[0]!.id, true)],
      ["closing a pile", false, () => service.setPileExpanded(service.snapshot.piles[0]!.id, false)],
      ["browsing a pile", false, () => service.replace(
        cyclePileTopCard(service.snapshot, service.snapshot.piles[0]!.id, 1),
      )],
      ["a card pulled out", true, () => service.toggleFile(FILE)],
      ["a name", true, () => service.namePile(service.positionOf("A.md")!.pileId, "Draft")],
      ["a moved pile", true, () => service.replace(
        setPilePosition(service.snapshot, service.positionOf("A.md")!.pileId, { x: 9, y: 9 }),
      )],
      ["a new named pile", true, () => service.addNamedPile("Next", { x: 0, y: 0 })],
      ["a renamed card", true, () => service.renamePath("A.md", "B.md")],
      ["a rename elsewhere", false, () => service.renamePath("Other.md", "Another.md")],
      ["a note missing from the vault", false, () => service.reconcile(vault([], ["U.md", "V.md"]))],
      ["a returning note", false, () => service.reconcile(vault(["B.md"], ["U.md", "V.md"]))],
      ["a deletion seen in the vault", false, () => service.reconcile(vault(["B.md"], ["U.md"]))],
      ["a deletion through Slipbox", true, () => service.forgetPath("V.md")],
      ["deleting a card outside the Desk", false, () => service.forgetPath("Other.md")],
      ["cleared cards", true, () => service.clearFiledCards()],
      ["nothing left to clear", false, () => service.clearFiledCards()],
    ];
    for (const [step, saves, run] of steps) {
      const before = changes();
      await run();
      await Promise.resolve();
      assert.equal(changes() - before, saves ? 1 : 0, step);
    }
    assert.deepEqual(service.snapshot.piles.map((pile) => pile.name), [
      undefined, "Draft", "Next",
    ]);
  });

  test("restores saved piles once their notes are indexed", () => {
    const saved: SavedDesk = {
      piles: [{
        id: "draft",
        name: "Draft",
        cards: ["A.md", "B.md", "C.md"].map((path) => ({ path, kind: "filed" })),
        position: { x: 3, y: 4 },
      }, {
        id: "home",
        cards: [{ path: "V.md", kind: "unfiled" }, { path: "U.md", kind: "unfiled" }],
      }],
      unfiledPileId: "home",
    };
    const { service, changes } = subject(true, saved);
    const waiting = service.snapshot;
    assert.deepEqual(service.pathsInPile("draft"), []);
    assert.deepEqual(saveDesk(service.snapshot), saved);
    service.reconcile(vault(["C.md"], ["U.md", "V.md"]));
    assert.equal(deskNeedsSaving(waiting, service.snapshot), false);
    assert.deepEqual(service.pathsInPile("home"), ["V.md", "U.md"]);
    service.reconcile(vault(["C.md", "A.md", "B.md"], ["U.md", "V.md"]));
    assert.deepEqual(service.pathsInPile("draft"), ["A.md", "B.md", "C.md"]);
    assert.deepEqual(saveDesk(service.snapshot), saved);
    assert.equal(deskNeedsSaving(waiting, service.snapshot), false);
    assert.equal(changes(), 0);
    service.fileCard("V.md");
    assert.equal(deskNeedsSaving(waiting, service.snapshot), true);
  });

  test("adopts piles from another device, keeping open piles and the card on show", async () => {
    const { service, changes } = subject();
    const notes = vault(["A.md", "B.md", "C.md"], []);
    let state = createPile(EMPTY_DESK, "one", [{ cardRef: "A.md", kind: "filed" }]);
    state = createPile(state, "two", [
      { cardRef: "B.md", kind: "filed" },
      { cardRef: "C.md", kind: "filed" },
    ]);
    await service.replace(cyclePileTopCard(state, "two", 1));
    await service.setPileExpanded("one", true);
    const before = changes();
    service.restore({
      piles: [
        { id: "two", name: "Draft", cards: ["B.md", "C.md"].map((path) => ({ path, kind: "filed" })) },
        { id: "one", cards: [{ path: "A.md", kind: "filed" }] },
      ],
      unfiledPileId: null,
    });
    service.reconcile(notes);
    assert.deepEqual(service.snapshot.piles.map((pile) => pile.id), ["two", "one"]);
    assert.equal(pileTopCard(service.snapshot.piles[0]!)?.cardRef, "C.md");
    assert.equal(service.isPileExpanded("one"), true);
    assert.equal(changes(), before);
  });

  test("New card in this pile appends to Unfiled and shows the new card on top", () => {
    const { service, changes } = subject(true, {
      piles: [{ id: "home", cards: [
        { path: "A.md", kind: "unfiled" }, { path: "B.md", kind: "unfiled" },
      ] }],
      unfiledPileId: "home",
    });
    service.reconcile(vault([], ["A.md", "B.md"]));
    const notes = vault([], ["A.md", "B.md", "New.md"]);
    service.reconcile(notes);
    assert.deepEqual(service.pathsInPile("home"), ["New.md", "A.md", "B.md"]);
    assert.equal(changes(), 0);
    service.placeUnfiledInPile("New.md", "home");
    assert.deepEqual(service.pathsInPile("home"), ["A.md", "B.md", "New.md"]);
    assert.equal(pileTopCard(service.snapshot.piles[0]!)?.cardRef, "New.md");
    assert.equal(changes(), 1);
    const restored = subject(true, saveDesk(service.snapshot)).service;
    restored.reconcile(notes);
    assert.deepEqual(restored.pathsInPile("home"), ["A.md", "B.md", "New.md"]);
  });

  test("appending in open Unfiled preserves a missing note's place and keeps the pile open", async () => {
    const { service, changes } = subject(true, {
      piles: [{ id: "home", cards: [
        { path: "A.md", kind: "unfiled" }, { path: "Missing.md", kind: "unfiled" },
      ] }],
      unfiledPileId: "home",
    });
    service.reconcile(vault([], ["A.md"]));
    await service.setPileExpanded("home", true);
    service.reconcile(vault([], ["A.md", "New.md"]));
    service.placeUnfiledInPile("New.md", "home");
    assert.equal(service.snapshot.unfiledPileId, "home");
    assert.equal(service.isPileExpanded("home"), true);
    assert.equal(service.snapshot.piles[0]?.top, undefined);
    service.reconcile(vault([], ["A.md", "New.md", "Missing.md"]));
    assert.deepEqual(service.pathsInPile("home"), ["A.md", "Missing.md", "New.md"]);
    assert.equal(changes(), 1);
  });
});
