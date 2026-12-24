import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { DeskSaver } from "../src/desk-saver.js";
import type { SavedDesk } from "../src/desk-storage.js";

const desk = (name: string): SavedDesk => ({
  piles: [{ id: "one", name, cards: [] }],
  unfiledPileId: null,
});

function subject(saved: SavedDesk | null = null) {
  const timers = new Set<() => void>();
  const written: (SavedDesk | null)[] = [];
  let current = desk("Unsaved");
  let fail = false;
  const saver = new DeskSaver(saved, {
    current: () => current,
    write: () => {
      const write = saver.beginWrite();
      if (!fail) {
        written.push(write.desk);
      }
      write.finish(fail ? "failed" : "saved");
      return Promise.resolve();
    },
    schedule: (callback) => { timers.add(callback); return callback; },
    cancelScheduled: (handle) => timers.delete(handle as () => void),
  });
  return {
    saver,
    timers,
    written,
    set: (name: string) => { current = desk(name); },
    fail: (value: boolean) => { fail = value; },
    elapse: () => {
      const due = [...timers];
      timers.clear();
      due.forEach((callback) => callback());
    },
  };
}

describe("DeskSaver", () => {
  test("groups quick changes into one write", () => {
    const s = subject();
    s.saver.changed();
    s.saver.changed();
    s.set("Latest");
    assert.equal(s.timers.size, 1);
    s.elapse();
    assert.deepEqual(s.written, [desk("Latest")]);
    assert.equal(s.saver.pending, false);
  });

  test("other writes carry the saved piles, not unsaved automatic changes", () => {
    const s = subject(desk("Saved"));
    assert.deepEqual(s.saver.beginWrite().desk, desk("Saved"));
    assert.equal(subject().saver.beginWrite().desk, null);
  });

  test("other writes carry a change that is still waiting", async () => {
    const s = subject(desk("Saved"));
    s.saver.changed();
    const write = s.saver.beginWrite();
    assert.deepEqual(write.desk, desk("Unsaved"));
    write.finish("saved");
    s.elapse();
    await s.saver.flush();
    assert.deepEqual(s.written, []);
  });

  test("writes a waiting change on quit and only then", async () => {
    const s = subject();
    await s.saver.flush();
    assert.deepEqual(s.written, []);
    s.saver.changed();
    await s.saver.flush();
    assert.equal(s.timers.size, 0);
    assert.deepEqual(s.written, [desk("Unsaved")]);
  });

  test("keeps a failed change waiting for the next write", async () => {
    const s = subject(desk("Saved"));
    s.fail(true);
    s.saver.changed();
    s.elapse();
    assert.equal(s.saver.pending, true);
    s.fail(false);
    await s.saver.flush();
    assert.deepEqual(s.written, [desk("Unsaved")]);
  });

  test("a change made during a write stays waiting", () => {
    const s = subject();
    s.saver.changed();
    const write = s.saver.beginWrite();
    s.saver.changed();
    write.finish("saved");
    assert.equal(s.saver.pending, true);
  });

  test("adopts piles from elsewhere unless a local change is waiting", () => {
    const s = subject(desk("Saved"));
    assert.equal(s.saver.accept(desk("Synced")), true);
    assert.deepEqual(s.saver.beginWrite().desk, desk("Synced"));
    s.saver.changed();
    assert.equal(s.saver.accept(desk("Later")), false);
    assert.deepEqual(s.saver.beginWrite().desk, desk("Unsaved"));
  });
});
