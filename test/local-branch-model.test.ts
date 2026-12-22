import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { buildLocalBranchModel } from "./helpers/local-branch-model.js";

import type {
  ExplicitBranch,
  ExplicitBranchIndex,
} from "../src/branch-links.js";
import { buildInferredStructure, EMPTY_INFERRED_STRUCTURE } from "../src/inferred-structure.js";
import { layoutLocalBranchModel } from "../src/local-branch-layout.js";
import {
  LocalBranchProjector,
  LocalBranchProjectorCache,
  localBranchTargets,
  type LocalBranchCard,
  type LocalBranchModel,
  type LocalBranchStrand,
} from "../src/local-branch-model.js";

const cards = (addresses: readonly string[]): LocalBranchCard[] =>
  addresses.map((address, index) => ({
    address,
    path: `${String(index).padStart(2, "0")}-${address}.md`,
    title: `Card ${address}`,
  }));

function explicitIndex(
  branches: readonly ExplicitBranch[] = [],
): ExplicitBranchIndex {
  const outgoing = group(branches, (branch) => branch.sourcePath);
  const incoming = group(branches, (branch) => branch.targetPath);
  return {
    outgoingBySourcePath: outgoing,
    incomingByTargetPath: incoming,
    parentByTargetPath: new Map(
      [...incoming].flatMap(([path, values]) =>
        values[0] === undefined ? [] : [[path, values[0]] as const]
      ),
    ),
  };
}

function group(
  branches: readonly ExplicitBranch[],
  key: (branch: ExplicitBranch) => string,
): ReadonlyMap<string, readonly ExplicitBranch[]> {
  const result = new Map<string, ExplicitBranch[]>();
  for (const branch of branches) {
    const path = key(branch);
    result.set(path, [...result.get(path) ?? [], branch]);
  }
  return result;
}

function model(
  allCards: readonly LocalBranchCard[],
  activePath: string,
  explicit = explicitIndex(),
) {
  return buildLocalBranchModel({
    activePath,
    cards: allCards,
    inferred: buildInferredStructure(allCards, "natural"),
    explicit,
  });
}

function allNodes(row: LocalBranchStrand | undefined) {
  assert.ok(row);
  return Array.from({ length: row.nodes.length }, (_, i) => row.nodes.at(i)!);
}

function currentNodes(model: LocalBranchModel | null) {
  return allNodes(model?.strands.find((row) => row.role === "current"));
}

describe("local branch model", () => {
  test("projects only visible departures and expands just the requested gap", () => {
    const allCards = cards(Array.from({ length: 2000 }, (_, i) => String(i)));
    const inspected = new Set<string>();
    class Departures extends Map<string, readonly ExplicitBranch[]> {
      override get(path: string) {
        inspected.add(path);
        return super.get(path);
      }
    }
    const projector = new LocalBranchProjector({
      cards: allCards,
      inferred: buildInferredStructure(allCards, "natural"),
      explicit: { ...explicitIndex(), outgoingBySourcePath: new Departures() },
    });
    const active = allCards[1900]!;
    const result = projector.modelForPath(active.path);
    assert.ok(result);
    assert.equal(localBranchTargets(result, "backward")[0]?.path, allCards[1899]?.path);
    assert.equal(localBranchTargets(result, "forward")[0]?.path, allCards[1901]?.path);
    assert.deepEqual([...inspected], [active.path]);
    const options = { strandExtent: 750 };
    const compact = layoutLocalBranchModel(result, options).strands[0]!;
    const visiblePaths = compact.items.flatMap((item) => item.kind === "node" ? [item.node.path] : []);
    assert.equal(visiblePaths.length, 12);
    assert.deepEqual(inspected, new Set(visiblePaths));
    const gap = compact.items.at(-1);
    assert.ok(gap?.kind === "gap" && gap.trailing);
    inspected.clear();
    const expanded = layoutLocalBranchModel(result, {
      ...options, expandedGapIds: new Set([gap.id]),
    }).strands[0]!;
    assert.equal(inspected.size, 12 + gap.count);
    assert.equal(expanded.items[0]?.id, compact.items[0]?.id);
    assert.equal(expanded.items.at(-1)?.kind, "node");
  });

  test("the current supplementary interval owns its cards even across compacted gaps", () => {
    const allCards = cards(["0", "1", "2", "02", "10", "20",
      ...Array.from({ length: 6999 }, (_, i) => "A-" + (i + 1))]);
    const source = allCards[1]!, target = allCards[5]!, active = allCards[25]!;
    const result = model(allCards, active.path, explicitIndex([
      { sourcePath: source.path, targetPath: target.path, sourceOrder: 0, label: "the supplement" },
    ]))!;
    const higher = result.strands.find((row) => row.role === "higher")!;
    const current = result.strands.find((row) => row.role === "current")!;
    assert.deepEqual(allNodes(higher).map((node) => node.address), ["0", "1", "2", "02", "10"]);
    assert.equal(higher.nodes.indexOfPath(active.path), -1);
    assert.equal(current.nodes.length, 7000);
    assert.equal(current.nodes.indexOfPath(active.path), 20);
    assert.equal(current.nodes.at(20)?.address, "A-20");
    assert.equal(localBranchTargets(result, "higher")[0]?.path, source.path);
    assert.equal(localBranchTargets(result, "beginning")[0]?.path, target.path);
    assert.equal(localBranchTargets(result, "forward")[0]?.address, "A-21");
    for (const placement of ["below", "left"] as const) {
      const layout = layoutLocalBranchModel(result, { strandExtent: 900, placement });
      const items = layout.strands.flatMap((row) => row.items);
      const paths = items.flatMap((item) => item.kind === "node" ? [item.node.path] : []);
      assert.equal(paths.length, new Set(paths).size);
      assert.ok([source, target, active].every(({ path }) => paths.includes(path)));
      const axis = placement === "left" ? "y" : "x";
      const position = (path: string) =>
        items.find((item) => item.kind === "node" && item.node.path === path)![axis];
      assert.ok(position(active.path) - position(source.path) + layout.nodeRadius < 900 / 2,
        "the full parent circle fits above or before the centred selection");
      assert.equal(items.reduce((n, item) => n + (item.kind === "node" ? 1 : item.count), 0), allCards.length);
      const label = layout.labels.get(higher.connection!)!;
      assert.equal(label.text, placement === "left" ? "the sup..." : "the supplement");
      assert.equal(label.fullText, "the supplement");
    }
  });

  test("retains both sides of a bounded branch and both notes sharing its start address", () => {
    const allCards = cards(["1", "2", "3", "3", "4", "5", "6"]);
    const [parent, , first, second, active, end] = allCards;
    const index = explicitIndex([
      { sourcePath: parent!.path, targetPath: second!.path, sourceOrder: 0, label: "branch" },
      { sourcePath: parent!.path, targetPath: end!.path, sourceOrder: 1, label: "next" },
    ]);
    const result = model(allCards, active!.path, index)!;
    const higher = result.strands.find((row) => row.role === "higher")!;
    assert.deepEqual(allNodes(higher).map((node) => node.address), ["1", "2", "5", "6"]);
    assert.equal(higher.nodes.indexOfPath(end!.path), 2);
    assert.deepEqual(currentNodes(result).map((n) => n.path), [first!.path, second!.path, active!.path]);
    assert.equal(higher.connection?.toPath, second!.path);
  });

  test("a long explicit interval keeps both duplicate paths and distant reconnections", () => {
    const addresses = Array.from({ length: 400 }, (_, i) => `P/${i}`);
    addresses.splice(31, 0, "P/31");
    const allCards = cards(["P", ...addresses, "Q"]);
    const first = allCards[32]!, exact = allCards[33]!, owner = allCards.at(-1)!;
    const active = allCards[252]!, distant = allCards[242]!, end = allCards[352]!;
    const projector = new LocalBranchProjector({
      cards: allCards,
      inferred: buildInferredStructure(allCards, "natural"),
      explicit: explicitIndex([
        { sourcePath: owner.path, targetPath: exact.path, sourceOrder: 0, label: "start" },
        { sourcePath: owner.path, targetPath: end.path, sourceOrder: 1, label: "next" },
        { sourcePath: distant.path, targetPath: exact.path, sourceOrder: 0, label: "return" },
      ]),
    });
    const id = `departure:explicit:${distant.path}:${exact.path}`;
    const result = projector.modelForPath(active.path, id);
    assert.ok(result);
    assert.equal(result.relationships[0]?.toPath, exact.path);
    assert.equal(localBranchTargets(result, "beginning")[0]?.path, first.path);
    const current = result.strands.find((row) => row.role === "current")!;
    assert.equal(current.nodes.indexOfPath(first.path), 0);
    assert.equal(current.nodes.indexOfPath(exact.path), 1);
    assert.equal(current.nodes.indexOfPath(end.path), -1);
    for (const placement of ["below", "left"] as const) {
      const layout = layoutLocalBranchModel(result, { strandExtent: 240, placement });
      const row = layout.strands.find((candidate) => candidate.strand === current)!;
      const paths = row.items.flatMap((item) => item.kind === "node" ? [item.node.path] : []);
      assert.deepEqual(paths, [first.path, exact.path, distant.path, active.path, allCards[351]!.path]);
    }
  });

  test("duplicate peers inherit an explicit parent when address inference is off", () => {
    const allCards = cards(["1", "1", "2"]);
    const [first, second, parent] = allCards;
    assert.ok(first && second && parent);
    const result = buildLocalBranchModel({
      cards: allCards, activePath: first.path, inferred: EMPTY_INFERRED_STRUCTURE,
      explicit: explicitIndex([
        { sourcePath: parent.path, targetPath: second.path, label: "peer", sourceOrder: 0 },
      ]),
    });
    assert.equal(localBranchTargets(result, "higher")[0]?.path, parent.path);
    assert.equal(localBranchTargets(result, "forward")[0]?.path, second.path);
  });

  test("builds inferred strand movement without wrapping", () => {
    const allCards = cards(["1", "1a", "1b", "1b1", "1c", "2"]);
    const result = model(allCards, allCards[2]?.path ?? "");

    assert.notEqual(result, null);
    assert.deepEqual(
      currentNodes(result)
        .map((node) => node.address),
      ["1a", "1b", "1c"],
    );
    assert.deepEqual(
      localBranchTargets(result, "backward").map((target) => target.address),
      ["1a"],
    );
    assert.deepEqual(
      localBranchTargets(result, "forward").map((target) => target.address),
      ["1c"],
    );
    assert.deepEqual(
      localBranchTargets(result, "beginning").map((target) => target.address),
      ["1a"],
    );
    assert.deepEqual(
      localBranchTargets(result, "inferred").map((target) => target.address),
      ["1b1"],
    );
    assert.deepEqual(
      localBranchTargets(result, "higher").map((target) => target.address),
      ["1"],
    );
    assert.equal(
      result?.strands.find((strand) => strand.role === "higher")?.connection
        ?.toPath,
      allCards[1]?.path,
    );
  });

  test("inherits explicit context while retaining the inferred higher target", () => {
    const allCards = cards(["1", "1a", "1b", "1c", "9"]);
    const branch: ExplicitBranch = {
      sourcePath: allCards[4]?.path ?? "",
      targetPath: allCards[1]?.path ?? "",
      label: "a",
      sourceOrder: 0,
    };
    const result = model(
      allCards,
      allCards[2]?.path ?? "",
      explicitIndex([branch]),
    );

    assert.deepEqual(
      currentNodes(result)
        .map((node) => node.address),
      ["1a", "1b", "1c"],
    );
    assert.deepEqual(
      localBranchTargets(result, "higher").map((target) => target.address),
      ["1", "9"],
    );
    assert.deepEqual(
      localBranchTargets(result, "beginning").map((target) => target.address),
      ["1a"],
    );
    assert.equal(
      result?.strands.find((strand) => strand.role === "higher")?.connection
        ?.kind,
      "explicit",
    );
  });

  test("shows every outgoing explicit relation and keeps its label", () => {
    const allCards = cards(["1", "1a", "2", "2a", "3"]);
    const active = allCards[0];
    const first = allCards[2];
    const second = allCards[4];
    assert.notEqual(active, undefined);
    assert.notEqual(first, undefined);
    assert.notEqual(second, undefined);
    if (active === undefined || first === undefined || second === undefined) {
      return;
    }
    const branches: ExplicitBranch[] = [
      {
        sourcePath: active.path,
        targetPath: first.path,
        label: "supplement",
        sourceOrder: 0,
      },
      {
        sourcePath: active.path,
        targetPath: second.path,
        label: "β",
        sourceOrder: 1,
      },
    ];
    const result = model(allCards, active.path, explicitIndex(branches));
    const explicit = result?.relationships.filter((relationship) =>
      relationship.kind === "explicit"
    ) ?? [];

    assert.deepEqual(explicit.map((relationship) => relationship.label), [
      "supplement",
      "β",
    ]);
    assert.deepEqual(
      currentNodes(result)
        .find((node) => node.path === active.path)?.departures
        .filter((departure) => departure.kind === "explicit")
        .map((departure) => departure.target.alias),
      ["supplement", "β"],
    );
    assert.deepEqual(
      result?.navigation.explicit.map((group) => ({
        path: group.targets[0]?.path,
        alias: group.targets[0]?.alias,
      })),
      [
        { path: first.path, alias: "supplement" },
        { path: second.path, alias: "β" },
      ],
    );
  });

  test("reconnects a supplementary branch to an exact higher-strand node", () => {
    const allCards = cards([
      "1/1",
      "1/2",
      "1/3",
      "1/4",
      "1/4.1",
      "1/5",
      "1/6",
    ]);
    const source = allCards[4];
    const target = allCards[5];
    assert.notEqual(source, undefined);
    assert.notEqual(target, undefined);
    if (source === undefined || target === undefined) {
      return;
    }
    const result = model(allCards, source.path, explicitIndex([{
      sourcePath: source.path,
      targetPath: target.path,
      label: "1/5",
      sourceOrder: 0,
    }]));
    const visiblePaths = result?.strands.flatMap((strand) =>
      allNodes(strand).map((node) => node.path)
    ) ?? [];

    assert.equal(new Set(visiblePaths).size, visiblePaths.length);
    assert.deepEqual(
      result?.strands.map((strand) => ({
        role: strand.role,
        addresses: allNodes(strand).map((node) => node.address),
      })),
      [
        {
          role: "higher",
          addresses: ["1/1", "1/2", "1/3", "1/4", "1/5", "1/6"],
        },
        { role: "current", addresses: ["1/4.1"] },
      ],
    );
    assert.deepEqual(result?.relationships, [{
      id: `departure:explicit:${source.path}:${target.path}`,
      fromStrandId: "current",
      toStrandId: "higher:inferred:1/4",
      fromPath: source.path,
      toPath: target.path,
      kind: "explicit",
      label: "1/5",
    }]);
    assert.deepEqual(
      localBranchTargets(result, "explicit").map((candidate) => candidate.path),
      [target.path],
    );
  });

  test("keeps an off-projection supplementary target as a bounded departure", () => {
    const allCards = cards([
      "1",
      "1a",
      "1b",
      "9",
      "9a",
      "9b",
    ]);
    const source = allCards[2];
    const target = allCards[4];
    assert.notEqual(source, undefined);
    assert.notEqual(target, undefined);
    if (source === undefined || target === undefined) {
      return;
    }
    const result = model(allCards, source.path, explicitIndex([{
      sourcePath: source.path,
      targetPath: target.path,
      label: "remote",
      sourceOrder: 0,
    }]));
    const departure = result?.strands.find((strand) =>
      strand.role === "departure" && strand.connection?.kind === "explicit"
    );

    assert.deepEqual(result?.relationships, []);
    assert.deepEqual(
      allNodes(departure).map((node) => node.address),
      ["9a", "9b"],
    );
    assert.equal(departure?.connection?.toPath, target.path);
  });

  test("reconnects to one exact duplicate-address target without merging peers", () => {
    const source: LocalBranchCard = {
      path: "inserted.md",
      address: "1/4.1",
      title: "Inserted",
    };
    const firstTarget: LocalBranchCard = {
      path: "first-1-5.md",
      address: "1/5",
      title: "First 1/5",
    };
    const exactTarget: LocalBranchCard = {
      path: "exact-1-5.md",
      address: "1/5",
      title: "Exact 1/5",
    };
    const allCards: LocalBranchCard[] = [
      { path: "1-1.md", address: "1/1", title: "1/1" },
      { path: "1-4.md", address: "1/4", title: "1/4" },
      source,
      firstTarget,
      exactTarget,
      { path: "1-6.md", address: "1/6", title: "1/6" },
    ];
    const result = model(allCards, source.path, explicitIndex([{
      sourcePath: source.path,
      targetPath: exactTarget.path,
      label: "exact",
      sourceOrder: 0,
    }]));
    const higher = result?.strands.find((strand) => strand.role === "higher");
    const visiblePaths = result?.strands.flatMap((strand) =>
      allNodes(strand).map((node) => node.path)
    ) ?? [];

    assert.deepEqual(
      allNodes(higher).filter((node) => node.address === "1/5")
        .map((node) => node.path),
      [firstTarget.path, exactTarget.path],
    );
    assert.equal(new Set(visiblePaths).size, visiblePaths.length);
    assert.equal(result?.relationships[0]?.toPath, exactTarget.path);
    assert.deepEqual(
      localBranchTargets(result, "explicit").map((candidate) => candidate.path),
      [exactTarget.path],
    );
  });

  test("partitions sibling continuations at every explicit branch start", () => {
    const allCards = cards([
      "57,2,25",
      "57,2,25a",
      "57,2,25b",
      "57,2,25c",
      "57,2,25d",
      "57,2,25e",
      "57,2,25f",
    ]);
    const active = allCards[0];
    assert.notEqual(active, undefined);
    if (active === undefined) {
      return;
    }
    const branches = [1, 2, 4, 6].flatMap((index, sourceOrder) => {
      const target = allCards[index];
      return target === undefined ? [] : [{
        sourcePath: active.path,
        targetPath: target.path,
        label: String(sourceOrder + 1),
        sourceOrder,
      }];
    });
    const result = model(allCards, active.path, explicitIndex(branches));
    const departures = result?.strands.filter((strand) =>
      strand.role === "departure"
    ) ?? [];

    assert.deepEqual(
      departures.map((strand) => allNodes(strand).map((node) => node.address)),
      [
        ["57,2,25a"],
        ["57,2,25b", "57,2,25c"],
        ["57,2,25d", "57,2,25e"],
        ["57,2,25f"],
      ],
    );
    assert.deepEqual(
      departures.map((strand) => strand.connection?.kind),
      ["explicit", "explicit", "explicit", "explicit"],
    );
    assert.deepEqual(
      currentNodes(result)
        .find((node) => node.path === active.path)?.departures
        .map((departure) => departure.kind),
      ["explicit", "explicit", "explicit", "explicit"],
    );
    const paths = departures.flatMap((strand) =>
      allNodes(strand).map((node) => node.path)
    );
    assert.equal(new Set(paths).size, paths.length);
  });

  test("keeps explicit continuations inside their inferred family", () => {
    const allCards = cards([
      "17,1",
      "17,1,1",
      "17,1,2",
      "17,1,3",
      "17,1A",
      "17,1a",
      "17,1b",
      "18",
    ]);
    const source = allCards[0];
    const explicitTarget = allCards[1];
    assert.notEqual(source, undefined);
    assert.notEqual(explicitTarget, undefined);
    if (source === undefined || explicitTarget === undefined) {
      return;
    }
    const explicit = explicitIndex([{
      sourcePath: source.path,
      targetPath: explicitTarget.path,
      label: "1",
      sourceOrder: 0,
    }]);
    const atSource = model(allCards, source.path, explicit);
    const departures = atSource?.strands.filter((strand) =>
      strand.role === "departure"
    ) ?? [];

    assert.deepEqual(
      departures.map((strand) => ({
        kind: strand.connection?.kind,
        addresses: allNodes(strand).map((node) => node.address),
      })),
      [
        {
          kind: "inferred",
          addresses: ["17,1A", "17,1a", "17,1b"],
        },
        {
          kind: "explicit",
          addresses: ["17,1,1", "17,1,2", "17,1,3"],
        },
      ],
    );
    assert.deepEqual(
      localBranchTargets(atSource, "inferred").map((target) => target.address),
      ["17,1A"],
    );

    const atExplicitContinuation = model(
      allCards,
      allCards[2]?.path ?? "",
      explicit,
    );
    assert.deepEqual(
      currentNodes(atExplicitContinuation).map((node) => node.address),
      ["17,1,1", "17,1,2", "17,1,3"],
    );
    assert.deepEqual(
      localBranchTargets(atExplicitContinuation, "backward").map((target) =>
        target.address
      ),
      ["17,1,1"],
    );
    assert.deepEqual(
      localBranchTargets(atExplicitContinuation, "forward").map((target) =>
        target.address
      ),
      ["17,1,3"],
    );
    assert.deepEqual(
      localBranchTargets(atExplicitContinuation, "beginning").map((target) =>
        target.address
      ),
      ["17,1,1"],
    );
    assert.equal(
      atExplicitContinuation?.strands.find((strand) =>
        strand.role === "higher"
      )?.connection?.kind,
      "explicit",
    );

    const atInferredFamily = model(
      allCards,
      allCards[4]?.path ?? "",
      explicit,
    );
    assert.deepEqual(
      currentNodes(atInferredFamily).map((node) => node.address),
      ["17,1A", "17,1a", "17,1b"],
    );
    assert.deepEqual(localBranchTargets(atInferredFamily, "backward"), []);
    assert.deepEqual(
      localBranchTargets(atInferredFamily, "forward").map((target) =>
        target.address
      ),
      ["17,1a"],
    );
    assert.equal(
      atInferredFamily?.strands.find((strand) => strand.role === "higher")
        ?.connection?.kind,
      "inferred",
    );
  });

  test("uses a singleton explicit row without a same-family successor", () => {
    const allCards = cards(["17,1", "17,1,1", "17,1A", "17,1a"]);
    const source = allCards[0];
    const explicitTarget = allCards[1];
    assert.notEqual(source, undefined);
    assert.notEqual(explicitTarget, undefined);
    if (source === undefined || explicitTarget === undefined) {
      return;
    }
    const result = model(allCards, source.path, explicitIndex([{
      sourcePath: source.path,
      targetPath: explicitTarget.path,
      label: "1",
      sourceOrder: 0,
    }]));

    assert.deepEqual(
      result?.strands.filter((strand) => strand.role === "departure")
        .map((strand) => ({
          kind: strand.connection?.kind,
          addresses: allNodes(strand).map((node) => node.address),
        })),
      [
        { kind: "inferred", addresses: ["17,1A", "17,1a"] },
        { kind: "explicit", addresses: ["17,1,1"] },
      ],
    );
  });

  test("offers every unclaimed inferred family as a command target", () => {
    const allCards = cards([
      "17,1",
      "17,1,1",
      "17,1,2",
      "17,1A",
      "17,1a",
    ]);
    const result = model(allCards, allCards[0]?.path ?? "");

    assert.deepEqual(
      result?.strands.filter((strand) =>
        strand.role === "departure" && strand.connection?.kind === "inferred"
      ).map((strand) => allNodes(strand).map((node) => node.address)),
      [
        ["17,1,1", "17,1,2"],
        ["17,1A", "17,1a"],
      ],
    );
    assert.deepEqual(
      localBranchTargets(result, "inferred").map((target) => target.address),
      ["17,1,1", "17,1A"],
    );
  });

  test("partitions explicit starts independently in multiple families", () => {
    const allCards = cards(["P", "P,1", "P,2", "PA", "Pa", "Pb"]);
    const source = allCards[0];
    const numericTarget = allCards[1];
    const letterTarget = allCards[4];
    assert.notEqual(source, undefined);
    assert.notEqual(numericTarget, undefined);
    assert.notEqual(letterTarget, undefined);
    if (
      source === undefined || numericTarget === undefined ||
      letterTarget === undefined
    ) {
      return;
    }
    const result = model(allCards, source.path, explicitIndex([
      {
        sourcePath: source.path,
        targetPath: letterTarget.path,
        label: "letter",
        sourceOrder: 0,
      },
      {
        sourcePath: source.path,
        targetPath: numericTarget.path,
        label: "number",
        sourceOrder: 1,
      },
    ]));

    assert.deepEqual(
      result?.strands.filter((strand) => strand.role === "departure")
        .map((strand) => ({
          kind: strand.connection?.kind,
          label: strand.connection?.label,
          addresses: allNodes(strand).map((node) => node.address),
        })),
      [
        { kind: "inferred", label: undefined, addresses: ["PA"] },
        {
          kind: "explicit",
          label: "letter",
          addresses: ["Pa", "Pb"],
        },
        {
          kind: "explicit",
          label: "number",
          addresses: ["P,1", "P,2"],
        },
      ],
    );
  });

  test("bounds promoted explicit strands at the next explicit start", () => {
    const allCards = cards([
      "57,2,25",
      "57,2,25a",
      "57,2,25b",
      "57,2,25c",
      "57,2,25d",
      "57,2,25e",
      "57,2,25f",
    ]);
    const source = allCards[0];
    assert.notEqual(source, undefined);
    if (source === undefined) {
      return;
    }
    const branches = [1, 2, 4, 6].flatMap((index, sourceOrder) => {
      const target = allCards[index];
      return target === undefined ? [] : [{
        sourcePath: source.path,
        targetPath: target.path,
        label: String(sourceOrder + 1),
        sourceOrder,
      }];
    });
    const explicit = explicitIndex(branches);
    const cases = [
      { activeIndex: 1, addresses: ["57,2,25a"] },
      { activeIndex: 2, addresses: ["57,2,25b", "57,2,25c"] },
      { activeIndex: 3, addresses: ["57,2,25b", "57,2,25c"] },
      { activeIndex: 4, addresses: ["57,2,25d", "57,2,25e"] },
      { activeIndex: 5, addresses: ["57,2,25d", "57,2,25e"] },
      { activeIndex: 6, addresses: ["57,2,25f"] },
    ];

    for (const subject of cases) {
      const active = allCards[subject.activeIndex];
      assert.notEqual(active, undefined);
      if (active === undefined) {
        continue;
      }
      const result = model(allCards, active.path, explicit);
      const current = result?.strands.find((strand) =>
        strand.role === "current"
      );
      assert.deepEqual(
        allNodes(current).map((node) => node.address),
        subject.addresses,
      );
      assert.equal(
        current?.knownEnd,
        true,
      );
      const currentIndex = subject.addresses.indexOf(active.address);
      assert.deepEqual(
        localBranchTargets(result, "backward").map((target) => target.address),
        currentIndex > 0 ? [subject.addresses[currentIndex - 1]] : [],
      );
      assert.deepEqual(
        localBranchTargets(result, "forward").map((target) => target.address),
        currentIndex < subject.addresses.length - 1
          ? [subject.addresses[currentIndex + 1]]
          : [],
      );
      assert.deepEqual(
        localBranchTargets(result, "beginning").map((target) => target.address),
        currentIndex > 0 ? [subject.addresses[0]] : [],
      );
    }
  });

  test("keeps only the inferred prefix before the first explicit branch", () => {
    const allCards = cards(["1", "1a", "1b", "1c", "1d", "1e", "1f"]);
    const active = allCards[0];
    const firstExplicit = allCards[2];
    const secondExplicit = allCards[4];
    assert.notEqual(active, undefined);
    assert.notEqual(firstExplicit, undefined);
    assert.notEqual(secondExplicit, undefined);
    if (
      active === undefined || firstExplicit === undefined ||
      secondExplicit === undefined
    ) {
      return;
    }
    const result = model(allCards, active.path, explicitIndex([
      {
        sourcePath: active.path,
        targetPath: firstExplicit.path,
        label: "first",
        sourceOrder: 0,
      },
      {
        sourcePath: active.path,
        targetPath: secondExplicit.path,
        label: "second",
        sourceOrder: 1,
      },
    ]));
    const departures = result?.strands.filter((strand) =>
      strand.role === "departure"
    ) ?? [];

    assert.deepEqual(
      departures.map((strand) => ({
        kind: strand.connection?.kind,
        addresses: allNodes(strand).map((node) => node.address),
      })),
      [
        { kind: "inferred", addresses: ["1a"] },
        { kind: "explicit", addresses: ["1b", "1c"] },
        { kind: "explicit", addresses: ["1d", "1e", "1f"] },
      ],
    );
    assert.deepEqual(
      currentNodes(result)
        .find((node) => node.path === active.path)?.departures
        .map((departure) => departure.kind),
      ["inferred", "explicit", "explicit"],
    );
  });

  test("renders duplicate addresses in Deck order and navigates them exactly", () => {
    const allCards: LocalBranchCard[] = [
      { path: "1.md", address: "1", title: "Parent" },
      { path: "a.md", address: "1a", title: "First" },
      { path: "b.md", address: "1a", title: "Second" },
      { path: "c.md", address: "1b", title: "Next" },
    ];
    const atNext = model(allCards, "c.md");
    const duplicates = currentNodes(atNext)
      .filter((node) => node.address === "1a");

    assert.deepEqual(duplicates.map((node) => node.path), ["a.md", "b.md"]);
    assert.deepEqual(duplicates.map((node) => node.duplicateIndex), [0, 1]);
    assert.deepEqual(
      localBranchTargets(atNext, "backward").map((target) => target.path),
      ["b.md"],
    );

    const atSecond = model(allCards, "b.md");
    assert.deepEqual(
      localBranchTargets(atSecond, "backward").map((target) => target.path),
      ["a.md"],
    );
    assert.deepEqual(
      localBranchTargets(atSecond, "forward").map((target) => target.path),
      ["c.md"],
    );
    assert.deepEqual(
      localBranchTargets(atSecond, "beginning").map((target) => target.path),
      ["a.md"],
    );

    const atFirst = model(allCards, "a.md");
    assert.deepEqual(
      localBranchTargets(atFirst, "forward").map((target) => target.path),
      ["b.md"],
    );
    assert.deepEqual(localBranchTargets(atFirst, "backward"), []);
    assert.deepEqual(localBranchTargets(atFirst, "beginning"), []);
  });

  test("enters a duplicate-address higher strand at its first Deck card", () => {
    const allCards: LocalBranchCard[] = [
      { path: "parent-a.md", address: "1", title: "First parent" },
      { path: "parent-b.md", address: "1", title: "Second parent" },
      { path: "child.md", address: "1a", title: "Child" },
    ];
    const result = model(
      allCards,
      "child.md",
      explicitIndex([{
        sourcePath: "parent-b.md",
        targetPath: "child.md",
        label: "child",
        sourceOrder: 0,
      }]),
    );

    assert.deepEqual(
      localBranchTargets(result, "higher").map((target) => target.path),
      ["parent-a.md"],
    );
  });

  test("enters duplicate-address supplementary targets in Deck order", () => {
    const source: LocalBranchCard = {
      path: "source.md",
      address: "1",
      title: "Source",
    };
    const first: LocalBranchCard = {
      path: "target-a.md",
      address: "9",
      title: "First target",
    };
    const second: LocalBranchCard = {
      path: "target-b.md",
      address: "9",
      title: "Second target",
    };
    const branches: ExplicitBranch[] = [
      {
        sourcePath: source.path,
        targetPath: second.path,
        label: "second",
        sourceOrder: 0,
      },
      {
        sourcePath: source.path,
        targetPath: first.path,
        label: "first",
        sourceOrder: 1,
      },
    ];
    const result = model(
      [source, first, second],
      source.path,
      explicitIndex(branches),
    );

    assert.deepEqual(
      localBranchTargets(result, "explicit").map((target) => ({
        path: target.path,
        alias: target.alias,
      })),
      [{ path: first.path, alias: "first" }],
    );
  });

  test("retains supplementary context across duplicate-address cards", () => {
    const source: LocalBranchCard = {
      path: "source.md",
      address: "1",
      title: "Source",
    };
    const first: LocalBranchCard = {
      path: "target-a.md",
      address: "9",
      title: "First target",
    };
    const second: LocalBranchCard = {
      path: "target-b.md",
      address: "9",
      title: "Second target",
    };
    const branch: ExplicitBranch = {
      sourcePath: source.path,
      targetPath: first.path,
      label: "x",
      sourceOrder: 0,
    };
    const result = model(
      [source, first, second],
      second.path,
      explicitIndex([branch]),
    );

    assert.deepEqual(
      currentNodes(result)
        .map((node) => node.path),
      [first.path, second.path],
    );
    assert.deepEqual(
      result?.strands.find((strand) => strand.role === "higher")?.connection,
      {
        fromPath: source.path,
        toPath: first.path,
        kind: "explicit",
        label: "x",
      },
    );
    assert.deepEqual(
      localBranchTargets(result, "backward").map((target) => target.path),
      [first.path],
    );
    assert.deepEqual(
      localBranchTargets(result, "beginning").map((target) => target.path),
      [first.path],
    );
    assert.deepEqual(
      localBranchTargets(result, "higher").map((target) => target.path),
      [source.path],
    );
  });

  test("prefers a duplicate card's direct supplementary context", () => {
    const firstSource: LocalBranchCard = {
      path: "source-a.md",
      address: "1",
      title: "First source",
    };
    const secondSource: LocalBranchCard = {
      path: "source-b.md",
      address: "2",
      title: "Second source",
    };
    const firstTarget: LocalBranchCard = {
      path: "target-a.md",
      address: "9",
      title: "First target",
    };
    const secondTarget: LocalBranchCard = {
      path: "target-b.md",
      address: "9",
      title: "Second target",
    };
    const result = model(
      [firstSource, secondSource, firstTarget, secondTarget],
      secondTarget.path,
      explicitIndex([
        {
          sourcePath: firstSource.path,
          targetPath: firstTarget.path,
          label: "first",
          sourceOrder: 0,
        },
        {
          sourcePath: secondSource.path,
          targetPath: secondTarget.path,
          label: "second",
          sourceOrder: 0,
        },
      ]),
    );

    const higher = result?.strands.find((strand) => strand.role === "higher");
    assert.equal(higher?.selectedPath, secondSource.path);
    assert.deepEqual(higher?.connection, {
      fromPath: secondSource.path,
      toPath: secondTarget.path,
      kind: "explicit",
      label: "second",
    });
    assert.deepEqual(
      localBranchTargets(result, "higher").map((target) => target.path),
      [secondSource.path],
    );
  });

  test("uses only the stable first explicit parent as local context", () => {
    const allCards = cards(["1", "1a", "8", "9"]);
    const target = allCards[1];
    const firstParent = allCards[2];
    const secondParent = allCards[3];
    assert.notEqual(target, undefined);
    assert.notEqual(firstParent, undefined);
    assert.notEqual(secondParent, undefined);
    if (
      target === undefined || firstParent === undefined ||
      secondParent === undefined
    ) {
      return;
    }
    const result = model(allCards, target.path, explicitIndex([
      {
        sourcePath: firstParent.path,
        targetPath: target.path,
        label: "first",
        sourceOrder: 0,
      },
      {
        sourcePath: secondParent.path,
        targetPath: target.path,
        label: "second",
        sourceOrder: 0,
      },
    ]));

    assert.deepEqual(
      localBranchTargets(result, "higher").map((candidate) => candidate.path),
      [allCards[0]?.path, firstParent.path],
    );
    assert.equal(
      result?.strands.find((strand) => strand.role === "higher")?.selectedPath,
      firstParent.path,
    );
  });

  test("expands a hidden departure as a relationship when its target is visible", () => {
    const allCards = cards(["1", "1a", "1a1", "1b", "9"]);
    const owner = allCards[1];
    const active = allCards[3];
    const explicitTarget = allCards[4];
    assert.notEqual(owner, undefined);
    assert.notEqual(active, undefined);
    assert.notEqual(explicitTarget, undefined);
    if (owner === undefined || active === undefined || explicitTarget === undefined) {
      return;
    }
    const branch: ExplicitBranch = {
      sourcePath: owner.path,
      targetPath: explicitTarget.path,
      label: "supplement",
      sourceOrder: 0,
    };
    const result = buildLocalBranchModel({
      activePath: active.path,
      cards: allCards,
      inferred: buildInferredStructure(allCards, "natural"),
      explicit: explicitIndex([branch]),
      expandedDepartureId:
        `departure:explicit:${owner.path}:${explicitTarget.path}`,
    });
    assert.equal(
      result?.strands.some((strand) => strand.role === "departure"),
      false,
    );
    assert.deepEqual(result?.relationships, [{
      id: `departure:explicit:${owner.path}:${explicitTarget.path}`,
      fromStrandId: "current",
      toStrandId: "higher:inferred:1",
      fromPath: owner.path,
      toPath: explicitTarget.path,
      kind: "explicit",
      label: "supplement",
    }]);
    assert.equal(
      result?.expandedDepartureId,
      `departure:explicit:${owner.path}:${explicitTarget.path}`,
    );
  });

  test("expands a stub from a base departure row without recursive stubs", () => {
    const allCards = cards(["1", "1a", "9", "9a", "9a1"]);
    const active = allCards[0];
    const explicitTarget = allCards[3];
    assert.notEqual(active, undefined);
    assert.notEqual(explicitTarget, undefined);
    if (active === undefined || explicitTarget === undefined) {
      return;
    }
    const projector = new LocalBranchProjector({
      cards: allCards,
      inferred: buildInferredStructure(allCards, "natural"),
      explicit: explicitIndex([{
        sourcePath: active.path,
        targetPath: explicitTarget.path,
        label: "supplement",
        sourceOrder: 0,
      }]),
    });
    const base = projector.modelForPath(active.path);
    const departureId = base?.strands.flatMap(allNodes)
      .find((node) => node.path === explicitTarget.path)?.departures
      .find((departure) => departure.kind === "inferred")?.id;
    assert.notEqual(departureId, undefined);
    if (departureId === undefined) {
      return;
    }
    const expanded = projector.modelForPath(active.path, departureId);
    const auxiliary = expanded?.strands.at(-1);

    assert.equal(expanded?.expandedDepartureId, departureId);
    assert.equal(auxiliary?.id, departureId);
    assert.deepEqual(
      allNodes(auxiliary).map((node) => node.address),
      ["9a1"],
    );
    assert.deepEqual(auxiliary?.nodes.at(0)?.departures, []);
    assert.equal(projector.modelForPath(active.path, "stale"), base);
    assert.equal(
      projector.modelForPath(
        active.path,
        `departure:explicit:${active.path}:${explicitTarget.path}`,
      ),
      base,
    );
  });

  test("expands a hidden departure owned by the higher row", () => {
    const allCards = cards(["1", "1a", "1b", "2", "2a"]);
    const active = allCards[2];
    const higherOwner = allCards[3];
    assert.notEqual(active, undefined);
    assert.notEqual(higherOwner, undefined);
    if (active === undefined || higherOwner === undefined) {
      return;
    }
    const projector = new LocalBranchProjector({
      cards: allCards,
      inferred: buildInferredStructure(allCards, "natural"),
      explicit: explicitIndex(),
    });
    const base = projector.modelForPath(active.path);
    const departureId = base?.strands.flatMap(allNodes)
      .find((node) => node.path === higherOwner.path)?.departures
      .find((departure) => departure.kind === "inferred")?.id;
    assert.notEqual(departureId, undefined);
    if (departureId === undefined) {
      return;
    }
    const result = projector.modelForPath(active.path, departureId);

    assert.equal(result?.expandedDepartureId, departureId);
    assert.deepEqual(
      allNodes(result?.strands.at(-1)).map((node) => node.address),
      ["2a"],
    );
  });

  test("reuses prepared projectors until snapshot or title settings change", () => {
    const cache = new LocalBranchProjectorCache();
    const firstSnapshot = {};
    const secondSnapshot = {};
    let creations = 0;
    const create = () => {
      creations += 1;
      return new LocalBranchProjector({
        cards: cards(["1", "1a"]),
        inferred: buildInferredStructure(cards(["1", "1a"]), "natural"),
        explicit: explicitIndex(),
      });
    };
    const first = cache.projectorFor({
      snapshot: firstSnapshot,
      titleSource: "basename",
      titleProperty: "title",
      create,
    });
    const repeated = cache.projectorFor({
      snapshot: firstSnapshot,
      titleSource: "basename",
      titleProperty: "title",
      create,
    });
    const titleChanged = cache.projectorFor({
      snapshot: firstSnapshot,
      titleSource: "frontmatter",
      titleProperty: "title",
      create,
    });
    const titlePropertyChanged = cache.projectorFor({
      snapshot: firstSnapshot,
      titleSource: "frontmatter",
      titleProperty: "heading",
      create,
    });
    const snapshotChanged = cache.projectorFor({
      snapshot: secondSnapshot,
      titleSource: "frontmatter",
      titleProperty: "heading",
      create,
    });

    assert.equal(first, repeated);
    assert.notEqual(titleChanged, first);
    assert.notEqual(titlePropertyChanged, titleChanged);
    assert.notEqual(snapshotChanged, titlePropertyChanged);
    assert.equal(creations, 4);
    assert.equal(
      snapshotChanged.modelForPath("00-1.md"),
      snapshotChanged.modelForPath("00-1.md"),
    );
  });

  test("prepares strand families once for repeated projector models", () => {
    const allCards = cards([
      "17,1",
      "17,1,1",
      "17,1,2",
      "17,1A",
      "17,1a",
    ]);
    const baseInferred = buildInferredStructure(allCards, "natural");
    let orderedAddressReads = 0;
    const inferred = {
      nodesByAddress: baseInferred.nodesByAddress,
      rootAddresses: baseInferred.rootAddresses,
      get orderedAddresses() {
        orderedAddressReads += 1;
        return baseInferred.orderedAddresses;
      },
    };
    const projector = new LocalBranchProjector({
      cards: allCards,
      inferred,
      explicit: explicitIndex(),
    });

    assert.equal(orderedAddressReads, 1);
    projector.modelForPath(allCards[0]?.path ?? "");
    projector.modelForPath(allCards[2]?.path ?? "");
    projector.modelForPath(allCards[2]?.path ?? "");
    assert.equal(orderedAddressReads, 1);
  });

  test("bounds explicit cycles and drops stale relations on rebuild", () => {
    const allCards = cards(["1", "2"]);
    const first = allCards[0];
    const second = allCards[1];
    assert.notEqual(first, undefined);
    assert.notEqual(second, undefined);
    if (first === undefined || second === undefined) {
      return;
    }
    const cyclic = explicitIndex([
      {
        sourcePath: first.path,
        targetPath: second.path,
        label: "next",
        sourceOrder: 0,
      },
      {
        sourcePath: second.path,
        targetPath: first.path,
        label: "return",
        sourceOrder: 0,
      },
    ]);
    const withCycle = model(allCards, first.path, cyclic);
    const rebuilt = model(allCards, first.path);

    assert.equal(withCycle?.strands.length, 2);
    assert.equal(withCycle?.strands.flatMap(allNodes).length, 2);
    assert.equal(withCycle?.relationships.length, 1);
    assert.equal(withCycle?.navigation.explicit.length, 1);
    assert.equal(
      rebuilt?.strands.some((strand) => strand.connection?.kind === "explicit"),
      false,
    );
    assert.deepEqual(rebuilt?.navigation.explicit, []);
  });

  test("does not claim a beginning or end for the root window", () => {
    const allCards = cards(["1", "2", "3"]);
    const result = model(allCards, allCards[1]?.path ?? "");
    const current = result?.strands.find((strand) => strand.role === "current");
    assert.equal(current?.knownBeginning, false);
    assert.equal(current?.knownEnd, false);
    assert.deepEqual(localBranchTargets(result, "beginning"), []);
  });
});
