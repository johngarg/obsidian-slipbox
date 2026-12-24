import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  DEFAULT_DATA,
  loadPluginData,
  normalizePluginState,
} from "../src/plugin-state.js";
import { DEFAULT_SETTINGS } from "../src/settings.js";

describe("normalizePluginState", () => {
  test("loads unique path bookmarks and drops every other state field", () => {
    assert.deepEqual(normalizePluginState({
      bookmarks: [
        { path: "Cards/here.md", label: "Old label" },
        { path: "Cards/here.md" },
        { zettelId: "8a" },
        { path: "Cards/there.md" },
      ],
      legacyDeskCards: [{ cardRef: "Cards/here.md", x: 1, y: 2, z: 3 }],
      entryPoints: [{ name: "Start", id: "8" }],
    }), {
      bookmarks: [
        { path: "Cards/here.md" },
        { path: "Cards/there.md" },
      ],
    });
  });

  test("keeps valid piles and drops malformed ones", () => {
    const card = (path: string, kind = "filed") => ({ path, kind });
    assert.deepEqual(normalizePluginState({
      desk: {
        piles: [
          null,
          { id: "", cards: [card("Blank.md")] },
          { id: "home", name: "Not a name", cards: [card("U.md", "unfiled")] },
          {
            id: "draft",
            name: "  Draft  ",
            cards: [card("A.md"), card("A.md"), card(""), card("X.md", "other"), "B.md", card("C.md")],
            position: { x: 1, y: 2, z: 3 },
            expanded: true,
          },
          { id: "draft", cards: [card("Repeated.md")] },
          { id: "again", cards: [card("A.md"), card("D.md")], position: { x: "1", y: 2 } },
          { id: "empty", cards: [] },
          { id: "waiting", name: "Waiting", cards: "none" },
        ],
        unfiledPileId: "home",
      },
    }), {
      bookmarks: [],
      desk: {
        piles: [
          { id: "home", cards: [card("U.md", "unfiled")] },
          {
            id: "draft",
            name: "Draft",
            cards: [card("A.md"), card("C.md")],
            position: { x: 1, y: 2 },
          },
          { id: "again", cards: [card("D.md")] },
          { id: "waiting", name: "Waiting", cards: [] },
        ],
        unfiledPileId: "home",
      },
    });
  });

  test("tells an empty Desk from data that has no Desk", () => {
    assert.deepEqual(
      normalizePluginState({ desk: { piles: [], unfiledPileId: "gone" } }),
      { bookmarks: [], desk: { piles: [], unfiledPileId: null } },
    );
    for (const desk of [undefined, null, [], "piles", { piles: null }]) {
      assert.deepEqual(normalizePluginState({ desk }), { bookmarks: [] });
    }
  });

  test("uses empty state for unknown data", () => {
    assert.deepEqual(normalizePluginState(null), { bookmarks: [] });
  });
});

describe("loadPluginData", () => {
  test("uses defaults without a reset notice for a new installation", () => {
    assert.deepEqual(loadPluginData(null), {
      data: DEFAULT_DATA,
      reset: false,
    });
  });

  test("loads and normalizes only canonical schema-14 fields", () => {
    const loaded = loadPluginData({
      schemaVersion: 14,
      settings: {
        ...DEFAULT_SETTINGS,
        branchLinkMarker: "→→",
        addressProperty: " signature ",
        deskCardSize: "large",
        showTooltips: true,
      },
      state: {
        bookmarks: [{ path: "Cards/here.md" }, { zettelId: "8a" }],
        legacyDeskCards: [{ cardRef: "Cards/here.md", x: 1, y: 2, z: 3 }],
      },
    });

    assert.equal(loaded.reset, false);
    assert.equal(loaded.data.settings.addressProperty, "signature");
    assert.equal(loaded.data.settings.deskCardSize, "large");
    assert.equal(loaded.data.settings.showTooltips, true);
    assert.equal(loaded.data.settings.outlineBranchLinks, true);
    assert.equal(loaded.data.settings.hideBranchLinkMarkers, true);
    assert.equal(Object.hasOwn(loaded.data.settings, "branchLinkMarker"), false);
    assert.deepEqual(loaded.data.state, {
      bookmarks: [{ path: "Cards/here.md" }],
    });
  });

  test("resets released beta schemas but salvages nested path bookmarks", () => {
    for (const schemaVersion of [11, 12, 13]) {
      const loaded = loadPluginData({
        schemaVersion,
        settings: {
          addressProperty: "signature",
          trayCardSize: "large",
          showCardTooltips: true,
          deckKeybindings: {
            "toggle-tray": [{ key: "q", modifiers: ["Alt"] }],
            "toggle-tray-without-focus": [{ key: "w", modifiers: ["Alt"] }],
          },
        },
        state: {
          bookmarks: [
            { path: "Cards/here.md" },
            { zettelId: "8a" },
            { path: "Cards/here.md" },
          ],
          legacyDeskCards: [{ cardRef: "Cards/here.md", x: 1, y: 2, z: 3 }],
        },
      });

      assert.equal(loaded.reset, true);
      assert.equal(loaded.data.settings, DEFAULT_SETTINGS);
      assert.deepEqual(loaded.data.state, {
        bookmarks: [{ path: "Cards/here.md" }],
      });
      assert.equal(loaded.data.schemaVersion, 14);
    }
  });

  test("discards flat pre-schema data and all of its state", () => {
    const loaded = loadPluginData({
      addressProperty: "signature",
      bookmarks: [{ path: "Cards/here.md" }],
      deskCards: [{ cardRef: "Cards/here.md", x: 1, y: 2, z: 3 }],
    });

    assert.equal(loaded.reset, true);
    assert.equal(loaded.data.settings, DEFAULT_SETTINGS);
    assert.deepEqual(loaded.data.state, { bookmarks: [] });
  });

  test("normalizes malformed current values instead of invoking a migration", () => {
    const loaded = loadPluginData({
      schemaVersion: 14,
      settings: {
        addressProperty: "",
        deskCardSize: "huge",
        showTooltips: "yes",
      },
      state: { bookmarks: "invalid" },
    });

    assert.equal(loaded.reset, false);
    assert.equal(loaded.data.settings.addressProperty, DEFAULT_SETTINGS.addressProperty);
    assert.equal(loaded.data.settings.deskCardSize, DEFAULT_SETTINGS.deskCardSize);
    assert.equal(loaded.data.settings.showTooltips, DEFAULT_SETTINGS.showTooltips);
    assert.equal(
      loaded.data.settings.outlineBranchLinks,
      DEFAULT_SETTINGS.outlineBranchLinks,
    );
    assert.equal(
      loaded.data.settings.hideBranchLinkMarkers,
      DEFAULT_SETTINGS.hideBranchLinkMarkers,
    );
    assert.deepEqual(loaded.data.state, { bookmarks: [] });
  });
});
