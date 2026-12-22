import { createHtmlElement, createSvgElement } from "./dom.js";
import { LABEL_HEIGHT, type BranchEdgeLabel } from "./local-branch-labels.js";
import {
  layoutLocalBranchModel,
  type LocalBranchLayout,
  type LocalBranchLayoutNode,
  type LocalBranchLayoutStrand,
} from "./local-branch-layout.js";
import type {
  LocalBranchDeparture,
  LocalBranchModel,
  LocalBranchTarget,
} from "./local-branch-types.js";

let svgLabelSequence = 0;

export interface LocalBranchSvgOptions {
  readonly parent: HTMLElement;
  readonly model: LocalBranchModel;
  readonly strandExtent: number;
  readonly placement?: "below" | "left";
  readonly expandedGapIds: ReadonlySet<string>;
  readonly expandedDepartureId: string | null;
  readonly showTooltips: boolean;
  readonly previewLinksOnHover: boolean;
  readonly activate: (targets: readonly LocalBranchTarget[]) => void | Promise<void>;
  readonly preview: (
    event: MouseEvent,
    target: SVGElement,
    destination: LocalBranchTarget,
    sourcePath: string,
  ) => void;
  readonly runAfterEditing: (reason: string, action: () => void) => void;
  readonly expandGap: (id: string) => void;
  readonly toggleDeparture: (
    departures: readonly LocalBranchDeparture[],
  ) => void | Promise<void>;
}

const NODE_LABEL_MAX_LINE_CHARACTERS = 5;
const NODE_LABEL_MAX_LINES = 2;
const NODE_LABEL_LINE_HEIGHT = 9;
const BRANCH_STUB_LENGTH = 12;
const BRANCH_STUB_HIT_EXTENSION = 10;
const BRANCH_STUB_HIT_CLEARANCE = 1;
const DIAGONAL_COMPONENT = Math.SQRT1_2;

/** Render a complete SVG projection without owning Deck or controller state. */
export function renderLocalBranchSvg(options: LocalBranchSvgOptions): void {
  new LocalBranchSvgRenderer(options).render();
}

class LocalBranchSvgRenderer {
  private readonly activeDocument: Document;
  private readonly visibleDepartureIds: ReadonlySet<string>;

  constructor(private readonly options: LocalBranchSvgOptions) {
    this.activeDocument = options.parent.ownerDocument;
    this.visibleDepartureIds = new Set(
      options.model.strands
        .filter((strand) =>
          strand.role === "departure" &&
          strand.id !== options.model.expandedDepartureId
        )
        .map((strand) => strand.id)
        .concat(options.model.relationships.map((relationship) => relationship.id)),
    );
  }

  render(): void {
    const scroller = createHtmlElement(this.activeDocument, "div");
    scroller.className = "slipbox-local-branch-scroller";
    this.options.parent.append(scroller);
    const layout = layoutLocalBranchModel(this.options.model, {
      strandExtent: this.options.strandExtent,
      placement: this.options.placement ?? "below",
      expandedGapIds: this.options.expandedGapIds,
    });
    const svg = this.svg("svg");
    svg.classList.add("slipbox-local-branch-graph");
    svg.setAttribute("width", String(layout.contentWidth));
    svg.setAttribute("height", String(layout.height));
    svg.setAttribute("viewBox", `0 0 ${layout.contentWidth} ${layout.height}`);
    svg.setAttribute("role", "group");
    this.labelSvg(svg, "Local branch diagram");
    scroller.append(svg);

    const edges = this.svg("g");
    edges.classList.add("slipbox-local-branch-edges");
    svg.append(edges);
    this.renderContinuationEdges(edges, layout);
    const higher = layout.strands.find(({ strand }) => strand.role === "higher");
    for (const { edge, fromId, toId } of layout.links) {
      const from = this.findNodeInStrand(layout, fromId, edge.fromPath);
      const to = this.findNodeInStrand(layout, toId, edge.toPath);
      if (from && to) {
        const line = this.renderBranchEdge(edges, from, to, edge.kind, layout.labels.get(edge));
        if (edge === higher?.strand.connection) line.classList.add("is-parent-link");
      }
    }
    for (const label of layout.labels.values()) this.renderEdgeLabel(edges, label);

    const items = this.svg("g");
    items.classList.add("slipbox-local-branch-items");
    svg.append(items);
    for (const row of layout.strands) {
      const group = this.svg("g");
      group.setAttribute("data-strand", row.strand.role);
      group.setAttribute("role", "group");
      this.labelSvg(group, row.strand.role === "current" ? "Current strand"
        : row.strand.role === "higher" ? "Higher strand" : "Branch");
      items.append(group);
      for (const item of row.items) {
        if (item.kind === "gap") {
          this.renderGap(
            group,
            item.id,
            item.count,
            item.x,
            item.y,
          );
        } else {
          this.renderNode(group, row, item, layout.nodeRadius);
        }
      }
    }

    const current = layout.strands.find(({ strand }) => strand.role === "current");
    const active = current === undefined ? null
      : this.findNodeInStrand(layout, current.strand.id, this.options.model.activePath);
    const connection = higher?.strand.connection;
    const parent = higher && connection
      ? this.findNodeInStrand(layout, higher.strand.id, connection.fromPath) : null;
    const entrance = current && connection
      ? this.findNodeInStrand(layout, current.strand.id, connection.toPath) : null;
    if (this.options.placement === "left") {
      this.options.parent.style.width = `${layout.contentWidth}px`;
      scroller.style.height = `${layout.viewportHeight}px`;
      const scrollTop = branchScroll(layout.viewportHeight, layout.height, active?.y, parent?.y, entrance?.y);
      scroller.scrollTop = scrollTop;
      this.options.parent.style.setProperty("--slipbox-branch-active-y", `${active === null ? layout.viewportHeight / 2 : active.y - scrollTop}px`);
    }
    if (this.options.placement !== "left" && active !== null && layout.contentWidth > layout.viewportWidth) {
      scroller.scrollLeft = branchScroll(layout.viewportWidth, layout.contentWidth, active.x, parent?.x, entrance?.x);
    }
  }

  private renderContinuationEdges(
    parent: SVGElement,
    layout: LocalBranchLayout,
  ): void {
    for (const row of layout.strands) {
      const first = row.items[0];
      const last = row.items.at(-1);
      if (row.strand.role === "current" && first && last && first !== last) {
        const track = this.svg("line");
        track.classList.add("slipbox-local-branch-track");
        track.setAttribute("aria-hidden", "true");
        track.setAttribute("x1", String(first.x));
        track.setAttribute("y1", String(first.y));
        track.setAttribute("x2", String(last.x));
        track.setAttribute("y2", String(last.y));
        parent.append(track);
      }
      for (let index = 1; index < row.items.length; index += 1) {
        const left = row.items[index - 1];
        const right = row.items[index];
        if (left === undefined || right === undefined) {
          continue;
        }
        const line = this.svg("line");
        line.classList.add("slipbox-local-branch-edge", "is-continuation");
        line.setAttribute("data-strand", row.strand.role);
        line.setAttribute("x1", String(left.x));
        line.setAttribute("y1", String(left.y));
        line.setAttribute("x2", String(right.x));
        line.setAttribute("y2", String(right.y));
        parent.append(line);
      }
    }
  }

  private renderBranchEdge(
    parent: SVGElement,
    from: LocalBranchLayoutNode,
    to: LocalBranchLayoutNode,
    kind: "inferred" | "explicit",
    label?: BranchEdgeLabel,
  ): SVGElement {
    if (label !== undefined) {
      const left = this.options.placement === "left";
      const sameStrand = left ? from.x === to.x : from.y === to.y;
      if (sameStrand) {
        const path = this.svg("path");
        path.classList.add("slipbox-local-branch-edge", `is-${kind}`);
        path.setAttribute("d", returnLinkPath(from, to, label, left));
        parent.append(path);
        return path;
      }
      if (Math.abs(label.x - (from.x + to.x) / 2) > 1e-9 ||
          Math.abs(label.y - (from.y + to.y) / 2) > 1e-9) {
        const route = this.svg("polyline");
        route.classList.add("slipbox-local-branch-edge", `is-${kind}`);
        route.setAttribute("points", `${from.x},${from.y} ${label.x},${label.y} ${to.x},${to.y}`);
        route.setAttribute("stroke-linejoin", "round");
        parent.append(route);
        return route;
      }
    }
    const line = this.svg("line");
    line.classList.add("slipbox-local-branch-edge", `is-${kind}`);
    line.setAttribute("x1", String(from.x));
    line.setAttribute("y1", String(from.y));
    line.setAttribute("x2", String(to.x));
    line.setAttribute("y2", String(to.y));
    parent.append(line);
    return line;
  }

  private renderEdgeLabel(
    parent: SVGElement,
    { x, y, width, text: visible, fullText }: BranchEdgeLabel,
  ): void {
    const group = this.svg("g");
    group.classList.add("slipbox-local-branch-edge-label");
    const background = this.svg("rect");
    background.setAttribute("x", String(x - width / 2));
    background.setAttribute("y", String(y - LABEL_HEIGHT / 2));
    background.setAttribute("width", String(width));
    background.setAttribute("height", String(LABEL_HEIGHT));
    background.setAttribute("rx", "4");
    const text = this.svg("text");
    text.setAttribute("x", String(x));
    text.setAttribute("y", String(y + 4));
    text.textContent = visible;
    group.append(background, text);
    this.appendTitle(group, fullText);
    parent.append(group);
  }

  private renderNode(
    parent: SVGElement,
    row: LocalBranchLayoutStrand,
    item: LocalBranchLayoutNode,
    radius: number,
  ): void {
    const node = item.node;
    const group = this.svg("g");
    group.classList.add("slipbox-local-branch-node");
    if (row.strand.role === "current" && node.path === this.options.model.activePath) {
      group.classList.add("is-active");
      group.setAttribute("aria-current", "true");
    }
    if (node.duplicateCount > 1) {
      group.classList.add("is-duplicate");
    }
    group.setAttribute("role", "button");
    group.setAttribute("tabindex", "0");
    group.setAttribute("data-focus-id", `node:${node.path}`);
    const duplicate = node.duplicateCount > 1
      ? `, duplicate ${node.duplicateIndex + 1} of ${node.duplicateCount}`
      : "";
    const label = `${node.address} · ${node.title}${duplicate}; ${node.path}`;
    this.labelSvg(group, label);
    const circle = this.svg("circle");
    circle.setAttribute("cx", String(item.x));
    circle.setAttribute("cy", String(item.y));
    circle.setAttribute("r", String(radius));
    const text = this.svg("text");
    text.setAttribute("x", String(item.x));
    const lines = wrapNodeLabel(node.address);
    const firstBaseline = item.y + 3 -
      ((lines.length - 1) * NODE_LABEL_LINE_HEIGHT) / 2;
    for (const [index, line] of lines.entries()) {
      const span = this.svg("tspan");
      span.setAttribute("x", String(item.x));
      span.setAttribute(
        "y",
        String(firstBaseline + index * NODE_LABEL_LINE_HEIGHT),
      );
      span.textContent = line;
      text.append(span);
    }
    group.append(circle, text);
    this.appendTitle(group, label);
    this.activateOnClickOrKeyboard(group, () => {
      void this.options.activate([node]);
    });
    group.addEventListener("mouseover", (event) => {
      if (this.options.previewLinksOnHover) {
        this.options.preview(
          event,
          group,
          node,
          this.options.model.activePath,
        );
      }
    });
    parent.append(group);

    const shown = row.strand.role === "higher" ? row.strand.connection : undefined;
    const hiddenDepartures = node.departures.filter((departure) =>
      !this.visibleDepartureIds.has(departure.id) &&
      !(shown?.fromPath === node.path && shown.kind === departure.kind &&
        shown.toPath === departure.target.path)
    );
    if (
      node.path !== this.options.model.activePath &&
      hiddenDepartures.length > 0
    ) {
      this.renderStub(parent, row, item, radius, hiddenDepartures);
    }
  }

  private renderStub(
    parent: SVGElement,
    row: LocalBranchLayoutStrand,
    item: LocalBranchLayoutNode,
    radius: number,
    departures: readonly LocalBranchDeparture[],
  ): void {
    const group = this.svg("g");
    group.classList.add("slipbox-local-branch-stub");
    if (departures.some((departure) =>
      this.options.expandedDepartureId === departure.id
    )) {
      group.classList.add("is-expanded");
    }
    group.setAttribute("role", "button");
    group.setAttribute("tabindex", "0");
    group.setAttribute("data-focus-id", `stub:${item.node.path}`);
    const inferredCount = departures.filter((departure) =>
      departure.kind === "inferred"
    ).length;
    const explicitCount = departures.length - inferredCount;
    const types = [
      ...(inferredCount === 0
        ? []
        : [`${inferredCount} inserted`]),
      ...(explicitCount === 0
        ? []
        : [`${explicitCount} supplementary`]),
    ].join(", ");
    const label = `${departures.length} hidden branch${
      departures.length === 1 ? "" : "es"
    } from ${item.node.address}: ${types}`;
    this.labelSvg(group, label);
    const line = this.svg("line");
    const verticalDirection = row.strand.role === "higher" ? -1 : 1;
    const radiusOffset = radius * DIAGONAL_COMPONENT;
    const stubOffset = BRANCH_STUB_LENGTH * DIAGONAL_COMPONENT;
    const dx = this.options.placement === "left" ? -verticalDirection : 1;
    const dy = this.options.placement === "left" ? 1 : verticalDirection;
    const startX = item.x + dx * radiusOffset;
    const startY = item.y + dy * radiusOffset;
    const endX = startX + dx * stubOffset;
    const endY = startY + dy * stubOffset;
    line.setAttribute("x1", String(startX));
    line.setAttribute("y1", String(startY));
    line.setAttribute("x2", String(endX));
    line.setAttribute("y2", String(endY));
    line.classList.add("slipbox-local-branch-stub-line");
    line.setAttribute("pointer-events", "none");
    const hit = this.svg("line");
    hit.classList.add("slipbox-local-branch-stub-hit");
    const hitStartOffset = (radius + BRANCH_STUB_HIT_CLEARANCE) *
      DIAGONAL_COMPONENT;
    const hitEndOffset = (
      radius + BRANCH_STUB_LENGTH + BRANCH_STUB_HIT_EXTENSION
    ) * DIAGONAL_COMPONENT;
    hit.setAttribute("x1", String(item.x + dx * hitStartOffset));
    hit.setAttribute(
      "y1",
      String(item.y + dy * hitStartOffset),
    );
    hit.setAttribute("x2", String(item.x + dx * hitEndOffset));
    hit.setAttribute(
      "y2",
      String(item.y + dy * hitEndOffset),
    );
    hit.setAttribute("stroke-linecap", "butt");
    group.append(line, hit);
    this.appendTitle(group, label);
    this.activateOnClickOrKeyboard(group, () => {
      void this.options.toggleDeparture(departures);
    });
    parent.append(group);
  }

  private renderGap(
    parent: SVGElement,
    id: string,
    count: number,
    x: number,
    y: number,
  ): void {
    const group = this.svg("g");
    group.classList.add("slipbox-local-branch-gap");
    group.setAttribute("role", "button");
    group.setAttribute("tabindex", "0");
    group.setAttribute("data-focus-id", `gap:${id}`);
    this.labelSvg(group, `Show ${count} omitted cards`);
    const hit = this.svg("rect");
    hit.setAttribute("x", String(x - 27));
    hit.setAttribute("y", String(y - 15));
    hit.setAttribute("width", "54");
    hit.setAttribute("height", "30");
    hit.setAttribute("rx", "8");
    const countText = this.svg("text");
    countText.classList.add("slipbox-local-branch-gap-count");
    countText.setAttribute("x", String(x));
    countText.setAttribute("y", String(y - 5));
    countText.textContent = String(count);
    const ellipsis = this.svg("text");
    ellipsis.classList.add("slipbox-local-branch-gap-ellipsis");
    ellipsis.setAttribute("x", String(x));
    ellipsis.setAttribute("y", String(y + 12));
    ellipsis.textContent = "…";
    group.append(hit, countText, ellipsis);
    this.activateOnClickOrKeyboard(group, () => {
      this.options.expandGap(id);
    });
    parent.append(group);
  }

  private activateOnClickOrKeyboard(
    target: SVGElement,
    action: () => void,
  ): void {
    target.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.options.runAfterEditing("local-branch-graph", action);
    });
    target.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      this.options.runAfterEditing("local-branch-graph", action);
    });
  }

  private findNodeInStrand(
    layout: LocalBranchLayout,
    strandId: string,
    path: string,
  ): LocalBranchLayoutNode | null {
    const row = layout.strands.find((candidate) =>
      candidate.strand.id === strandId
    );
    if (row === undefined) {
      return null;
    }
    return row.items.find(
      (candidate): candidate is LocalBranchLayoutNode =>
        candidate.kind === "node" && candidate.node.path === path,
    ) ?? null;
  }

  /** Obsidian treats aria-label as an HTML tooltip target; SVG needs a reference. */
  private labelSvg(parent: SVGElement, label: string): void {
    const description = this.svg("desc");
    description.id = `slipbox-branch-svg-label-${++svgLabelSequence}`;
    description.textContent = label;
    parent.append(description);
    parent.setAttribute("aria-labelledby", description.id);
  }

  private appendTitle(parent: SVGElement, label: string): void {
    if (!this.options.showTooltips) {
      return;
    }
    const title = this.svg("title");
    title.textContent = label;
    parent.append(title);
  }

  private svg<K extends keyof SVGElementTagNameMap>(
    name: K,
  ): SVGElementTagNameMap[K] {
    return createSvgElement(this.activeDocument, name);
  }
}

/** Round the two turns into the label's lane without crossing intervening cards. */
function returnLinkPath(
  from: LocalBranchLayoutNode,
  to: LocalBranchLayoutNode,
  label: BranchEdgeLabel,
  left: boolean,
): string {
  const start = left ? from.y : from.x;
  const end = left ? to.y : to.x;
  const offset = left ? label.x - from.x : label.y - from.y;
  const bend = Math.sign(end - start) * Math.min(Math.abs(end - start) / 2, Math.abs(offset));
  const lane = (position: number) => left ? `${label.x},${position}` : `${position},${label.y}`;
  return `M${from.x},${from.y} Q${lane(start)} ${lane(start + bend)} ` +
    `L${lane(end - bend)} Q${lane(end)} ${to.x},${to.y}`;
}

/** Prefer a centred selection, but keep the incoming branch in view when it fits. */
function branchScroll(
  viewport: number,
  extent: number,
  active: number | undefined,
  parent: number | undefined,
  entrance: number | undefined,
): number {
  if (active === undefined) return 0;
  let start = active - viewport / 2;
  if (parent !== undefined && entrance !== undefined) {
    const first = Math.min(parent, entrance, active) - 26;
    const last = Math.max(parent, entrance, active) + 26;
    if (last - first <= viewport) start = Math.max(last - viewport, Math.min(first, start));
  }
  return Math.max(0, Math.min(extent - viewport, start));
}

function truncateBeginning(value: string, length: number): string {
  const characters = Array.from(value);
  return characters.length <= length
    ? value
    : `…${characters.slice(-Math.max(1, length - 1)).join("")}`;
}

function wrapNodeLabel(value: string): readonly string[] {
  const visible = truncateBeginning(
    value,
    NODE_LABEL_MAX_LINE_CHARACTERS * NODE_LABEL_MAX_LINES,
  );
  const characters = Array.from(visible);
  if (characters.length <= NODE_LABEL_MAX_LINE_CHARACTERS) {
    return [visible];
  }

  const minimumBreak = characters.length - NODE_LABEL_MAX_LINE_CHARACTERS;
  const maximumBreak = NODE_LABEL_MAX_LINE_CHARACTERS;
  const midpoint = characters.length / 2;
  const naturalBreak = characters
    .map((character, index) => ({ character, index: index + 1 }))
    .filter(({ character, index }) =>
      (character === "," || character === "/") &&
      index >= minimumBreak && index <= maximumBreak
    )
    .sort((left, right) =>
      Math.abs(left.index - midpoint) - Math.abs(right.index - midpoint)
    )[0]?.index;
  const breakAt = naturalBreak ?? Math.ceil(midpoint);

  return [
    characters.slice(0, breakAt).join(""),
    characters.slice(breakAt).join(""),
  ];
}
