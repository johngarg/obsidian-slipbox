import { fixtureNodes } from "./helpers/local-branch-model.js";
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { layoutLocalBranchModel } from "../src/local-branch-layout.js";
import type {
  LocalBranchModel,
  LocalBranchNode,
} from "../src/local-branch-model.js";

const node = (index: number): LocalBranchNode => ({
  path: `${index}.md`,
  address: String(index),
  title: `Card ${index}`,
  duplicateIndex: 0,
  duplicateCount: 1,
  departures: index === 5 ? [{
    id: "departure:inferred:5",
    kind: "inferred",
    label: "Inserted branch",
    target: { path: "5a.md", address: "5a", title: "Card 5a" },
  }] : [],
});

const model: LocalBranchModel = {
  activePath: "5.md",
  activeAddress: "5",
  expandedDepartureId: null,
  relationships: [],
  strands: [{
    id: "current",
    role: "current",
    nodes: fixtureNodes(Array.from({ length: 12 }, (_, index) => node(index))),
    selectedPath: "5.md",
    knownBeginning: true,
    knownEnd: true,
  }],
  navigation: {
    backward: [],
    forward: [],
    beginning: [],
    inferred: [],
    explicit: [],
    higher: [],
  },
};

describe("local branch layout", () => {
  test("leaves a 40-percent narrower gap between adjacent nodes", () => {
    const result = layoutLocalBranchModel(model, { strandExtent: 840 });
    const first = result.strands[0]?.items[0];
    const second = result.strands[0]?.items[1];
    const centreDistance = (second?.x ?? 0) - (first?.x ?? 0);
    const visibleGap = centreDistance - result.nodeRadius * 2;

    assert.equal(Math.abs(visibleGap - 19.2) < 1e-9, true);
  });

  test("places a departure beneath the next slot after its source", () => {
    const currentNodes = Array.from({ length: 9 }, (_, index) => node(index));
    const source = currentNodes[2];
    assert.notEqual(source, undefined);
    if (source === undefined) {
      return;
    }
    const target = node(20);
    const result = layoutLocalBranchModel({
      ...model,
      activePath: source.path,
      activeAddress: source.address,
      strands: [
        {
          ...model.strands[0]!,
          nodes: fixtureNodes(currentNodes),
          selectedPath: source.path,
        },
        {
          id: "departure:explicit:2:20",
          role: "departure",
          nodes: fixtureNodes([target]),
          selectedPath: target.path,
          knownBeginning: true,
          knownEnd: true,
          connection: {
            fromPath: source.path,
            toPath: target.path,
            kind: "explicit",
          },
        },
      ],
    }, { strandExtent: 840 });
    const current = result.strands[0]?.items;
    const departure = result.strands[1]?.items;
    const nextNode = current?.find((item) =>
      item.kind === "node" && item.node.path === currentNodes[3]?.path
    );
    const targetNode = departure?.find((item) =>
      item.kind === "node" && item.node.path === target.path
    );

    assert.equal(targetNode?.x, nextNode?.x);
    assert.ok(Math.abs(targetNode!.y - nextNode!.y - 57.2) < 1e-9);
    assert.equal(result.nodeRadius, 19);
  });

  for (const placement of ["left", "below"] as const) {
    test(`reserves clearance around the visible label and preserves its full text when ${placement}`, () => {
      const left = placement === "left";
      const limit = left ? 10 : 14;
      const cases = [
        ["A", "A"],
        ["x".repeat(limit), "x".repeat(limit)],
        ["x".repeat(limit + 1), "x".repeat(limit - 3) + "..."],
        ["界".repeat(20), "界".repeat(left ? 4 : 7) + "..."],
      ] as const;
      for (const [label, expected] of cases) {
        const connection = { fromPath: "5.md", toPath: "20.md", kind: "explicit" as const, label };
        const departure = {
          ...model.strands[0]!, id: "departure", role: "departure" as const,
          nodes: fixtureNodes([node(20)]), selectedPath: "20.md",
        };
        const layout = layoutLocalBranchModel({
          ...model,
          strands: [model.strands[0]!, { ...departure, connection }, {
            ...departure, id: "inserted", nodes: fixtureNodes([node(21)]), selectedPath: "21.md",
            connection: { fromPath: "5.md", toPath: "21.md", kind: "inferred" },
          }],
        }, { strandExtent: 840, placement });
        const cross = left ? "x" : "y";
        const [first, second, third] = layout.strands.map((row) => row.items[0]![cross]);
        const visible = layout.labels.get(connection)!;
        const step = left ? 57.2 + (visible.width - 18) : 86;
        assert.ok(Math.abs(Math.abs(first! - second!) - step) < 1e-9);
        assert.ok(Math.abs(Math.abs(second! - third!) - 57.2) < 1e-9);
        assert.ok(Math.abs(visible[cross] - (first! + second!) / 2) < 1e-9);
        assert.equal(visible.text, expected);
        assert.equal(visible.fullText, label);
        assert.ok(visible.width <= (left ? 82 : 106));
      }
    });
  }

  test("each lane to the left fits its widest label without widening adjacent lanes", () => {
    const connection = { fromPath: "5.md", toPath: "20.md", kind: "explicit" as const, label: "1" };
    const departure = {
      ...model.strands[0]!, id: "departure", role: "departure" as const,
      nodes: fixtureNodes([node(20), node(21)]), selectedPath: "20.md", connection,
    };
    // Two digits at the same height need separate columns. The longer
    // label sits lower down and can share the column nearest the source.
    const second = {
      id: "second", fromStrandId: "current", toStrandId: "departure",
      fromPath: "4.md", toPath: "21.md", kind: "explicit" as const, label: "2",
    };
    const third = { ...second, id: "third", fromPath: "6.md", label: "long label" };
    const layout = layoutLocalBranchModel({
      ...model, strands: [model.strands[0]!, departure], relationships: [second, third],
    }, { strandExtent: 840, placement: "left" });
    const digits = [layout.labels.get(connection)!, layout.labels.get(second)!];
    const [near, far] = digits.sort((a, b) => b.x - a.x);
    const wide = layout.labels.get(third)!;
    assert.ok(near && far && wide.width > near.width);
    assert.equal(near.x, wide.x);
    assert.ok(Math.abs(near.y - far.y) < 1e-9);
    const right = layout.strands[0]!.items[0]!.x;
    const left = layout.strands[1]!.items[0]!.x;
    assert.ok(Math.abs(right - (wide.x + wide.width / 2) - 19.6) < 1e-9);
    assert.ok(Math.abs((wide.x - wide.width / 2) - (far.x + far.width / 2) - 6) < 1e-9);
    assert.ok(Math.abs(far.x - far.width / 2 - left - 19.6) < 1e-9);
  });

  test("only the column beside an omission button needs extra room", () => {
    const source = node(1);
    const current = { ...model.strands[0]!, selectedPath: source.path };
    const branches = [node(20), node(21)].map((target, i) => ({
      ...current, id: target.path, role: "departure" as const,
      nodes: fixtureNodes([target]), selectedPath: target.path,
      connection: { fromPath: source.path, toPath: target.path, kind: "explicit" as const, label: String(i + 1) },
    }));
    const diagram = {
      ...model, activePath: source.path, activeAddress: source.address, strands: [current, ...branches],
    };
    const compact = layoutLocalBranchModel(diagram, { strandExtent: 240, placement: "left" });
    const gap = compact.strands[0]!.items.find((item) => item.kind === "gap");
    assert.ok(gap);
    const label = compact.labels.get(branches[0]!.connection)!;
    assert.ok(gap.x - 27 - (label.x + label.width / 2) >= 6 - 1e-9);
    const first = compact.strands[1]!.items[0]!.x;
    const second = compact.strands[2]!.items[0]!.x;
    assert.ok(gap.x - first > 57.2);
    assert.ok(Math.abs(first - second - 57.2) < 1e-9);

    const expanded = layoutLocalBranchModel(diagram, {
      strandExtent: 240, placement: "left", expandedGapIds: new Set([gap.id]),
    });
    const [a, b] = expanded.strands.map((row) => row.items[0]!.x);
    assert.ok(Math.abs(a! - b! - 57.2) < 1e-9);
  });

  test("keeps a promoted current strand aligned with its higher source", () => {
    const higherNodes = Array.from({ length: 9 }, (_, index) => node(index));
    const source = higherNodes[2];
    const next = higherNodes[3];
    const currentNodes = [node(20), node(21), node(22)];
    const beginning = currentNodes[0];
    const active = currentNodes[1];
    assert.notEqual(source, undefined);
    assert.notEqual(next, undefined);
    assert.notEqual(beginning, undefined);
    assert.notEqual(active, undefined);
    if (
      source === undefined || next === undefined ||
      beginning === undefined || active === undefined
    ) {
      return;
    }
    const result = layoutLocalBranchModel({
      ...model,
      activePath: active.path,
      activeAddress: active.address,
      strands: [
        {
          id: "higher:inferred:2",
          role: "higher",
          nodes: fixtureNodes(higherNodes),
          selectedPath: source.path,
          knownBeginning: true,
          knownEnd: true,
          connection: {
            fromPath: source.path,
            toPath: beginning.path,
            kind: "inferred",
          },
        },
        {
          id: "current",
          role: "current",
          nodes: fixtureNodes(currentNodes),
          selectedPath: active.path,
          knownBeginning: true,
          knownEnd: true,
        },
      ],
    }, { strandExtent: 840 });
    const higherNext = result.strands[0]?.items.find((item) =>
      item.kind === "node" && item.node.path === next.path
    );
    const currentBeginning = result.strands[1]?.items.find((item) =>
      item.kind === "node" && item.node.path === beginning.path
    );

    assert.equal(currentBeginning?.x, higherNext?.x);
  });

  test("preserves active and known boundaries while creating omission runs", () => {
    const result = layoutLocalBranchModel(model, { strandExtent: 310 });
    const items = result.strands[0]?.items ?? [];
    const visiblePaths = items.flatMap((item) =>
      item.kind === "node" ? [item.node.path] : []
    );
    assert.equal(visiblePaths.includes("0.md"), true);
    assert.equal(visiblePaths.includes("5.md"), true);
    assert.equal(visiblePaths.includes("11.md"), true);
    assert.equal(items.some((item) => item.kind === "gap"), true);
    assert.equal(
      items.every((item) => item.kind === "node" || item.count > 1),
      true,
    );
  });

  test("keeps a compacted relationship endpoint visible", () => {
    const higherNodes = Array.from({ length: 12 }, (_, index) => node(index));
    const source = {
      ...node(20),
      path: "source.md",
      address: "1/4.1",
      title: "Source",
    };
    const result = layoutLocalBranchModel({
      ...model,
      activePath: source.path,
      activeAddress: source.address,
      relationships: [{
        id: "departure:explicit:source.md:10.md",
        fromStrandId: "current",
        toStrandId: "higher",
        fromPath: source.path,
        toPath: "10.md",
        kind: "explicit",
        label: "10",
      }],
      strands: [
        {
          id: "higher",
          role: "higher",
          nodes: fixtureNodes(higherNodes),
          selectedPath: "0.md",
          knownBeginning: false,
          knownEnd: false,
          connection: {
            fromPath: "5.md",
            toPath: source.path,
            kind: "inferred",
          },
        },
        {
          id: "current",
          role: "current",
          nodes: fixtureNodes([source]),
          selectedPath: source.path,
          knownBeginning: true,
          knownEnd: true,
        },
      ],
    }, { strandExtent: 240 });
    const visibleHigherPaths = result.strands[0]?.items.flatMap((item) =>
      item.kind === "node" ? [item.node.path] : []
    ) ?? [];

    assert.equal(visibleHigherPaths.includes("10.md"), true);
    assert.equal(
      result.strands[0]?.items.some((item) => item.kind === "gap"),
      true,
    );
  });

  test("renders singleton omission runs as nodes", () => {
    const nodes = Array.from({ length: 5 }, (_, index) => node(index));
    const result = layoutLocalBranchModel({
      ...model,
      activePath: "2.md",
      activeAddress: "2",
      strands: [{
        ...model.strands[0]!,
        nodes: fixtureNodes(nodes),
        selectedPath: "2.md",
      }],
    }, { strandExtent: 240 });
    const items = result.strands[0]?.items ?? [];

    assert.deepEqual(
      items.map((item) => item.kind),
      ["node", "node", "node", "node", "node"],
    );
    assert.equal(result.contentWidth > result.viewportWidth, true);
  });

  test("expands exactly the activated omitted run into horizontal overflow", () => {
    const compact = layoutLocalBranchModel(model, { strandExtent: 310 });
    const gap = compact.strands[0]?.items.find((item) => item.kind === "gap");
    assert.notEqual(gap, undefined);
    if (gap === undefined) {
      return;
    }
    const expanded = layoutLocalBranchModel(model, {
      strandExtent: 310,
      expandedGapIds: new Set([gap.id]),
    });
    assert.equal(expanded.contentWidth > expanded.viewportWidth, true);
    assert.equal(
      expanded.strands[0]?.items.some((item) => item.id === gap.id),
      false,
    );
  });

  test("returns identical geometry for identical inputs", () => {
    assert.deepEqual(
      layoutLocalBranchModel(model, { strandExtent: 640 }),
      layoutLocalBranchModel(model, { strandExtent: 640 }),
    );
  });
});

test("left placement transposes strand positions and grows columns leftward", () => {
  const branched = { ...model, strands: [...model.strands, { ...model.strands[0]!, id: "departure", role: "departure" as const }] };
  const below = layoutLocalBranchModel(branched, { strandExtent: 640 });
  const left = layoutLocalBranchModel(branched, { strandExtent: 640, placement: "left" });
  assert.equal(left.contentWidth, below.height);
  assert.equal(left.height, below.contentWidth);
  assert.equal(left.nodeRadius, below.nodeRadius);
  for (let row = 0; row < below.strands.length; row++) {
    const source = below.strands[row]!;
    const target = left.strands[row]!;
    source.items.forEach((item, index) => {
      assert.equal(target.items[index]?.x, below.height - item.y);
      assert.equal(target.items[index]?.y, item.x);
    });
  }
  assert.ok(left.strands[1]!.items[0]!.x < left.strands[0]!.items[0]!.x);
});
