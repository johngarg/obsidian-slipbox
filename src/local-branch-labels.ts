import type { LocalBranchLayoutStrand } from "./local-branch-layout.js";
import type { LocalBranchConnection, LocalBranchRelationship } from "./local-branch-types.js";

export interface BranchEdgeLabel {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly text: string;
  readonly fullText: string;
}

export const LABEL_HEIGHT = 18;
const MAX_CHARACTERS = 14;
const LABEL_GAP = 6;
// Leave room for the widest gap button (27 px either side) and diagonal stubs.
const STRAND_CLEARANCE = 34;

function measureLabel(fullText: string) {
  const characters = Array.from(fullText);
  const visible = characters.length > MAX_CHARACTERS
    ? [...characters.slice(0, MAX_CHARACTERS - 1), "…"]
    : characters;
  // The graph uses 10 px monospace. Allow for wider glyphs without measuring the DOM.
  const width = visible.reduce((size, char) => size + (char.charCodeAt(0) < 128 ? 7 : 11), 8);
  return { text: visible.join(""), fullText, width: Math.max(18, width) };
}

export interface BranchLink {
  readonly edge: LocalBranchConnection;
  readonly fromId: string;
  readonly toId: string;
}

// The same file can appear in the higher and current strands. Both the label
// and its line must use the endpoints in the specified strands.
export function branchLinks(
  strands: readonly LocalBranchLayoutStrand[],
  relationships: readonly LocalBranchRelationship[],
): BranchLink[] {
  const links: BranchLink[] = [];
  const current = strands.find(({ strand }) => strand.role === "current")?.strand.id;
  for (const { strand } of strands) {
    const edge = strand.connection;
    if (!edge || current === undefined) continue;
    links.push(strand.role === "higher"
      ? { edge, fromId: strand.id, toId: current }
      : { edge, fromId: current, toId: strand.id });
  }
  for (const edge of relationships) {
    links.push({ edge, fromId: edge.fromStrandId, toId: edge.toStrandId });
  }
  return links;
}

/** Reserve space before a strand for its incoming links and same-strand detours.
 * Work in strand coordinates until the final rotation. Text always stays upright.
 */
export function spaceBranchLabels(
  strands: readonly LocalBranchLayoutStrand[],
  edges: readonly BranchLink[],
  extent: number,
  left: boolean,
) {
  const labels = new Map<LocalBranchConnection, BranchEdgeLabel>();
  if (!edges.some(({ edge }) => edge.label !== undefined)) {
    return { strands, labels, extra: 0 };
  }
  const rows = new Map(strands.map(({ strand, items }, row) => {
    const positions = new Map<string, number>();
    for (const item of items) {
      if (item.kind === "node") positions.set(item.node.path, item.x);
    }
    return [strand.id, { row, positions }];
  }));
  const pending = edges.flatMap(({ edge, fromId, toId }) => {
    const from = rows.get(fromId);
    const to = rows.get(toId);
    const a = from?.positions.get(edge.fromPath);
    const b = to?.positions.get(edge.toPath);
    if (!from || !to || a === undefined || b === undefined || edge.label === undefined) return [];
    const label = measureLabel(edge.label);
    const half = (left ? LABEL_HEIGHT : label.width) / 2;
    const x = Math.max(half + 2, Math.min(extent - half - 2, (a + b) / 2));
    // Two links on the same strand must not share a segment of their detours.
    const same = from.row === to.row;
    const start = same ? Math.min(x - half, a, b) : x - half;
    const end = same ? Math.max(x + half, a, b) : x + half;
    return [{ edge, label, x, start, end, row: Math.max(from.row, to.row) }];
  });
  type Lane = { end: number; thickness: number; items: typeof pending };
  const lanes = strands.map((): Lane[] => []);
  for (const item of pending.sort((a, b) => a.start - b.start)) {
    const band = lanes[item.row]!;
    let lane = band.find((candidate) => candidate.end + LABEL_GAP <= item.start);
    if (!lane) {
      lane = { end: 0, thickness: 0, items: [] };
      band.push(lane);
    }
    lane.end = item.end;
    lane.thickness = Math.max(lane.thickness, left ? item.label.width : LABEL_HEIGHT);
    lane.items.push(item);
  }

  let extra = 0;
  const spaced = strands.map((strand, index) => {
    const band = lanes[index]!;
    if (band.length > 0) {
      const previous = strands[index - 1];
      // The toolbar occupies the top of a below-card diagram.
      let y = previous ? previous.y + extra + STRAND_CLEARANCE : left ? 6 : 26;
      for (const lane of band) {
        for (const { edge, label, x } of lane.items) {
          labels.set(edge, { ...label, x, y: y + lane.thickness / 2 });
        }
        y += lane.thickness + LABEL_GAP;
      }
      extra = y - LABEL_GAP + STRAND_CLEARANCE - strand.y;
    }
    if (extra === 0) return strand;
    const y = strand.y + extra;
    return { ...strand, y, items: strand.items.map((item) => ({ ...item, y })) };
  });
  return { strands: spaced, labels, extra };
}
