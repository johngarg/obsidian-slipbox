import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { CardIndexRuntime } from "../src/card-index-runtime.js";
import type { CardIndex, VaultCardIndex } from "../src/card-index.js";

const SNAPSHOT = { filed: [] } as unknown as VaultCardIndex;

function subject() {
  const events: string[] = [];
  const scheduled = new Map<number, () => void>();
  let sequence = 0;
  const index = {
    snapshot: SNAPSHOT,
    buildSnapshot: () => {
      events.push("build");
      return SNAPSHOT;
    },
    publish: (snapshot: VaultCardIndex) => {
      assert.equal(snapshot, SNAPSHOT);
      events.push("publish-index");
    },
    configure: () => undefined,
  } as unknown as CardIndex;
  const runtime = new CardIndexRuntime(index, {
    reconcile: (snapshot) => {
      assert.equal(snapshot, SNAPSHOT);
      events.push("reconcile");
    },
    publish: () => {
      events.push("publish-views");
      return Promise.resolve();
    },
    schedule: (callback) => {
      sequence += 1;
      scheduled.set(sequence, callback);
      return sequence;
    },
    cancelScheduled: (handle) => scheduled.delete(handle as number),
    reportBackgroundError: assert.fail,
  });
  return { runtime, events, scheduled };
}

describe("CardIndexRuntime", () => {
  test("publishes, reconciles, runs callbacks, then refreshes views", async () => {
    const { runtime, events } = subject();
    await runtime.refresh({
      afterReconcile: (snapshot) => {
        assert.equal(snapshot, SNAPSHOT);
        events.push("callback");
      },
    });
    assert.deepEqual(events, [
      "build",
      "publish-index",
      "reconcile",
      "callback",
      "publish-views",
    ]);
  });

  test("releases one queued refresh after a nested write fails", async () => {
    const { runtime, events, scheduled } = subject();
    runtime.queue();
    await assert.rejects(runtime.suppressQueuedRefresh(async () => {
      assert.equal(scheduled.size, 0);
      runtime.queue({ afterReconcile: () => events.push("outer") });
      await runtime.suppressQueuedRefresh(async () => {
        runtime.queue({ afterReconcile: () => events.push("inner") });
      });
      assert.equal(scheduled.size, 0);
      throw new Error("write failed");
    }), /write failed/);
    assert.equal(scheduled.size, 1);
    const callback = [...scheduled.values()][0];
    assert.ok(callback);
    callback();
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(events, ["build", "publish-index", "reconcile", "outer", "inner", "publish-views"]);
  });

  test("a post-write refresh consumes the pending callbacks without another rebuild", async () => {
    const { runtime, events, scheduled } = subject();
    await runtime.suppressQueuedRefresh(async () => {
      runtime.queue({ afterReconcile: () => events.push("queued") });
      runtime.queue();
    });
    await runtime.refresh({ afterReconcile: () => events.push("explicit") });
    assert.equal(scheduled.size, 0);
    assert.deepEqual(events, ["build", "publish-index", "reconcile", "queued", "explicit", "publish-views"]);
  });

  test("a write holds events while a prior refresh ends, but allows an explicit refresh", async () => {
    const { runtime, events, scheduled } = subject();
    const prior = runtime.refresh();
    await runtime.suppressQueuedRefresh(async () => {
      runtime.queue({ afterReconcile: () => events.push("queued") });
      await prior;
      assert.equal(scheduled.size, 0);
      assert.deepEqual(events, ["build", "publish-index", "reconcile", "publish-views"]);
      await runtime.refresh();
      assert.deepEqual(events.slice(4), ["build", "publish-index", "reconcile", "queued", "publish-views"]);
    });
    assert.equal(scheduled.size, 0);
  });

  test("disposal during a write discards pending callbacks", async () => {
    const { runtime, events, scheduled } = subject();
    await runtime.suppressQueuedRefresh(async () => {
      runtime.queue({ afterReconcile: () => assert.fail() });
      runtime.dispose();
    });
    assert.equal(scheduled.size, 0);
    assert.deepEqual(events, []);
  });
});
