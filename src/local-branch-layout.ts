import { NODE_RADIUS, SLOT_WIDTH } from "./local-branch-geometry.js";
import {
  branchLinks,
  spaceBranchLabels,
  type BranchEdgeLabel,
  type BranchLink,
} from "./local-branch-labels.js";
import type {
  LocalBranchModel,
  LocalBranchNode,
  LocalBranchStrand,
} from "./local-branch-model.js";
import type { LocalBranchConnection, LocalBranchDeparture } from "./local-branch-types.js";

export interface LocalBranchLayoutNode {
  readonly kind: "node";
  readonly id: string;
  readonly node: LocalBranchNode;
  readonly hiddenDepartures: readonly LocalBranchDeparture[];
  readonly x: number;
  readonly y: number;
}

export interface LocalBranchLayoutGap {
  readonly kind: "gap";
  readonly id: string;
  readonly count: number;
  readonly leading: boolean;
  readonly trailing: boolean;
  readonly x: number;
  readonly y: number;
}

export type LocalBranchLayoutItem = LocalBranchLayoutNode | LocalBranchLayoutGap;

export interface LocalBranchLayoutStrand {
  readonly strand: LocalBranchStrand;
  readonly items: readonly LocalBranchLayoutItem[];
  readonly y: number;
}

export interface LocalBranchLayout {
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly placement: "below" | "left";
  readonly contentWidth: number;
  readonly height: number;
  readonly nodeRadius: number;
  readonly strands: readonly LocalBranchLayoutStrand[];
  readonly labels: ReadonlyMap<LocalBranchConnection, BranchEdgeLabel>;
  readonly links: readonly BranchLink[];
}

export interface LocalBranchLayoutOptions {
  readonly strandExtent: number;
  readonly placement?: "below" | "left";
  readonly expandedGapIds?: ReadonlySet<string>;
}

const PADDING_X = 30;
const PADDING_Y = 26;

/** Deterministic strand layout with width-sensitive omission runs. */
export function layoutLocalBranchModel(
  model: LocalBranchModel,
  options: LocalBranchLayoutOptions,
): LocalBranchLayout {
  const viewportWidth = Math.max(240, Math.min(900, options.strandExtent));
  const budget = Math.max(
    3,
    Math.floor((viewportWidth - PADDING_X * 2) / SLOT_WIDTH),
  );
  const requiredPaths = connectionEndpoints(model);
  const visibleDepartures = new Set(model.relationships.map((edge) => edge.id));
  for (const strand of model.strands) {
    if (strand.role === "departure" && strand.id !== model.expandedDepartureId) {
      visibleDepartures.add(strand.id);
    }
  }
  // The current card lines up with the centre of the Deck card. In a long
  // strand, reserve space before it for the parent link and an omission gap.
  const hasParent = model.strands.some((strand) => strand.role === "higher");
  const linkedBudget = Math.max(3, 2 * (Math.floor(budget / 2) - 2));
  const projected = model.strands.map((strand) => projectStrand(
    strand,
    hasParent && strand.role === "current" && strand.nodes.length > budget
      ? linkedBudget : budget,
    requiredPaths,
    options.expandedGapIds ?? new Set(),
    (node) => {
      if (node.path === model.activePath) return [];
      const shown = strand.role === "higher" ? strand.connection : undefined;
      return node.departures.filter((departure) =>
        !visibleDepartures.has(departure.id) &&
        !(shown?.fromPath === node.path && shown.kind === departure.kind &&
          shown.toPath === departure.target.path)
      );
    },
  ));
  const maxItems = Math.max(1, ...projected.map((items) => items.length));
  const expanded = projected.some((items) => items.length > budget);
  const baseContentWidth = expanded
    ? Math.max(viewportWidth, PADDING_X * 2 + maxItems * SLOT_WIDTH)
    : viewportWidth;
  const strands: LocalBranchLayoutStrand[] = [];
  projected.forEach((items, rowIndex) => {
    const strand = model.strands[rowIndex];
    if (strand === undefined) {
      throw new Error("Branch layout lost its source strand");
    }
    // Use the same step in both directions. Only actual labels need extra room.
    const y = PADDING_Y + NODE_RADIUS + rowIndex * SLOT_WIDTH;
    const rowWidth = Math.max(1, items.length) * SLOT_WIDTH;
    let startX = expanded
      ? PADDING_X + SLOT_WIDTH / 2
      : Math.max(
        PADDING_X + SLOT_WIDTH / 2,
        (baseContentWidth - rowWidth) / 2 + SLOT_WIDTH / 2,
      );
    const connection = positioningConnection(model, strand);
    const alignedStart = connection === undefined
      ? null
      : alignedStrandStart(strands, items, connection);
    if (alignedStart !== null) {
      startX = alignedStart;
    }
    strands.push({
      strand,
      y,
      items: items.map((item, itemIndex): LocalBranchLayoutItem => ({
        ...item,
        x: startX + itemIndex * SLOT_WIDTH,
        y,
      })),
    });
  });
  const rightmostItemX = strands.reduce(
    (right, row) => Math.max(right, row.items.at(-1)?.x ?? 0),
    0,
  );
  const contentWidth = Math.max(
    baseContentWidth,
    rightmostItemX + PADDING_X + SLOT_WIDTH / 2,
  );
  const links = branchLinks(strands, model.relationships);
  const spaced = spaceBranchLabels(strands, links, contentWidth, options.placement === "left");
  const crossExtent = PADDING_Y * 2 + NODE_RADIUS * 2 +
    Math.max(0, strands.length - 1) * SLOT_WIDTH + spaced.extra;
  if (options.placement === "left") {
    for (const [edge, label] of spaced.labels) {
      spaced.labels.set(edge, { ...label, x: crossExtent - label.y, y: label.x });
    }
    return {
      viewportWidth: crossExtent, viewportHeight: viewportWidth,
      contentWidth: crossExtent, height: contentWidth, nodeRadius: NODE_RADIUS,
      placement: "left", links, labels: spaced.labels,
      strands: spaced.strands.map((strand) => ({ ...strand,
        items: strand.items.map((item) => ({ ...item, x: crossExtent - item.y, y: item.x })),
      })),
    };
  }
  return {
    viewportWidth, viewportHeight: crossExtent, contentWidth, height: crossExtent,
    placement: "below", nodeRadius: NODE_RADIUS, strands: spaced.strands, links, labels: spaced.labels,
  };
}

function positioningConnection(
  model: LocalBranchModel,
  strand: LocalBranchStrand,
): LocalBranchConnection | undefined {
  if (strand.role === "departure") {
    return strand.connection;
  }
  if (strand.role !== "current") {
    return undefined;
  }
  return model.strands.find((candidate) => candidate.role === "higher")
    ?.connection;
}

function alignedStrandStart(
  strands: readonly LocalBranchLayoutStrand[],
  items: readonly UnpositionedItem[],
  connection: LocalBranchConnection,
): number | null {
  const source = findPositionedNode(strands, connection.fromPath);
  const targetIndex = items.findIndex((item) =>
    item.kind === "node" && item.node.path === connection.toPath
  );
  return source === null || targetIndex < 0
    ? null
    : source.x + SLOT_WIDTH - targetIndex * SLOT_WIDTH;
}

function findPositionedNode(
  strands: readonly LocalBranchLayoutStrand[],
  path: string,
): LocalBranchLayoutNode | null {
  for (const strand of strands) {
    const node = strand.items.find(
      (item): item is LocalBranchLayoutNode =>
        item.kind === "node" && item.node.path === path,
    );
    if (node !== undefined) {
      return node;
    }
  }
  return null;
}

type UnpositionedItem = Omit<LocalBranchLayoutNode, "x" | "y"> |
  Omit<LocalBranchLayoutGap, "x" | "y">;

function projectStrand(
  strand: LocalBranchStrand,
  budget: number,
  requiredPaths: ReadonlySet<string>,
  expandedGapIds: ReadonlySet<string>,
  hiddenDepartures: (node: LocalBranchNode) => readonly LocalBranchDeparture[],
): readonly UnpositionedItem[] {
  const { nodes } = strand;
  const result: UnpositionedItem[] = [];
  function appendNode(index: number): void {
    const node = nodes.at(index);
    if (node !== undefined) {
      result.push({
        kind: "node", id: `${strand.id}:node:${index}:${node.path}`,
        node, hiddenDepartures: hiddenDepartures(node),
      });
    }
  }
  if (nodes.length <= budget) {
    for (let index = 0; index < nodes.length; index++) appendNode(index);
    return result;
  }

  const selectedIndex = Math.max(0, nodes.indexOfPath(strand.selectedPath));
  const visible = new Set([selectedIndex]);
  for (const path of requiredPaths) {
    const index = nodes.indexOfPath(path);
    if (index >= 0) visible.add(index);
  }
  if (strand.knownBeginning) visible.add(0);
  if (strand.knownEnd) visible.add(nodes.length - 1);

  for (let distance = 1; visible.size < budget; distance += 1) {
    const left = selectedIndex - distance;
    const right = selectedIndex + distance;
    if (left >= 0) visible.add(left);
    if (visible.size < budget && right < nodes.length) visible.add(right);
  }

  // Jump from one visible position to the next without walking the omitted run.
  function appendGap(start: number, end: number): void {
    if (start >= end) return;
    const id = `${strand.id}:gap:${start}:${end}`;
    if (end - start === 1 || expandedGapIds.has(id)) {
      for (let index = start; index < end; index++) appendNode(index);
    } else {
      result.push({
        kind: "gap",
        id,
        count: end - start,
        leading: start === 0,
        trailing: end === nodes.length,
      });
    }
  }
  let start = 0;
  for (const index of [...visible].sort((a, b) => a - b)) {
    appendGap(start, index);
    appendNode(index);
    start = index + 1;
  }
  appendGap(start, nodes.length);
  return result;
}

function connectionEndpoints(model: LocalBranchModel): ReadonlySet<string> {
  const result = new Set<string>([model.activePath]);
  for (const strand of model.strands) {
    if (strand.connection !== undefined) {
      result.add(strand.connection.fromPath);
      result.add(strand.connection.toPath);
    }
  }
  for (const relationship of model.relationships) {
    result.add(relationship.fromPath);
    result.add(relationship.toPath);
  }
  return result;
}
