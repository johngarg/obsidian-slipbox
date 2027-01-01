import { fixtureNodes } from "./helpers/local-branch-model.js";
import { Window } from "happy-dom";
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { createHtmlElement } from "../src/dom.js";
import type {
  LocalBranchModel,
  LocalBranchNode,
} from "../src/local-branch-model.js";
import {
  localBranchTrayWidth,
  LocalBranchViewController,
} from "../src/local-branch-view.js";

function assertLabelsClear(graph: Element): void {
  const attr = (element: Element, name: string) => Number(element.getAttribute(name));
  const boxes = Array.from(graph.querySelectorAll("circle"), (circle) => {
    const r = attr(circle, "r");
    return { x: attr(circle, "cx") - r, y: attr(circle, "cy") - r, w: 2 * r, h: 2 * r };
  });
  const rect = (element: Element) => ({
    x: attr(element, "x"), y: attr(element, "y"),
    w: attr(element, "width"), h: attr(element, "height"),
  });
  boxes.push(...Array.from(graph.querySelectorAll(".slipbox-local-branch-gap rect"), rect));
  for (const label of Array.from(graph.querySelectorAll(".slipbox-local-branch-edge-label rect"), rect)) {
    assert.ok(label.x >= 0 && label.y >= 0);
    assert.ok(label.x + label.w <= attr(graph, "width") && label.y + label.h <= attr(graph, "height"));
    for (const box of boxes) {
      assert.ok(label.x + label.w < box.x || box.x + box.w < label.x ||
        label.y + label.h < box.y || box.y + box.h < label.y, "label overlaps another diagram item");
    }
    boxes.push(label);
  }
}

function svgLabel(element: Element | null | undefined): string {
  const id = element?.getAttribute("aria-labelledby");
  return id ? element?.ownerDocument.getElementById(id)?.textContent ?? "" : "";
}

const branchNode = (
  path: string,
  address: string,
  departures = 0,
): LocalBranchNode => ({
  path,
  address,
  title: `Card ${address}`,
  duplicateIndex: 0,
  duplicateCount: 1,
  departures: departures === 0 ? [] : [{
    id: `departure:inferred:${address}`,
    kind: "inferred",
    label: "Inserted branch",
    target: { path: `${path}-child`, address: `${address}a`, title: "Child" },
  }],
});

const MODEL: LocalBranchModel = {
  activePath: "b.md",
  activeAddress: "1b",
  expandedDepartureId: null,
  relationships: [],
  strands: [{
    id: "current",
    role: "current",
    nodes: fixtureNodes([branchNode("a.md", "1a", 1), branchNode("b.md", "1b")]),
    selectedPath: "b.md",
    knownBeginning: true,
    knownEnd: true,
  }],
  navigation: {
    backward: [{
      id: "backward:1a",
      movement: "backward",
      label: "Move backward",
      targets: [{ path: "a.md", address: "1a", title: "Card 1a" }],
    }],
    forward: [],
    beginning: [{
      id: "beginning:1a",
      movement: "beginning",
      label: "Move to beginning",
      targets: [{ path: "a.md", address: "1a", title: "Card 1a" }],
    }],
    inferred: [],
    explicit: [],
    higher: [],
  },
};

function fixture(
  model: LocalBranchModel = MODEL,
  ownerWidth = 520,
  stageWidth = 900,
  showTooltips = false,
  placement: "left" | "below" | "hidden" = "below",
  orientation: "horizontal" | "vertical" = "vertical",
) {
  const htmlNamespace = "http://www.w3.org/1999/xhtml";
  const window = new Window();
  Object.assign(window.HTMLElement.prototype, {
    setCssProps(this: HTMLElement, props: Record<string, string>) {
      for (const [name, value] of Object.entries(props)) this.style.setProperty(name, value);
    },
  });
  const document = window.document as unknown as Document;
  const createNamespacedElement = document.createElementNS.bind(document);
  Object.assign(window, {
    createEl: (tag: string) => createNamespacedElement(htmlNamespace, tag),
    createDiv: () => createNamespacedElement(htmlNamespace, "div"),
    createSvg: (tag: string) =>
      createNamespacedElement("http://www.w3.org/2000/svg", tag),
  });
  Object.defineProperty(document, "win", { value: window });
  const first = createHtmlElement(document, "article");
  const second = createHtmlElement(document, "article");
  const stage = createHtmlElement(document, "div");
  Object.defineProperty(first, "offsetWidth", { value: ownerWidth });
  Object.defineProperty(second, "offsetWidth", { value: ownerWidth });
  Object.defineProperty(stage, "clientWidth", { value: stageWidth });
  stage.className = "slipbox-deck-stage";
  const space = createHtmlElement(document, "div");
  space.className = "slipbox-space";
  const deck = createHtmlElement(document, "div");
  deck.className = "slipbox-deck-cards";
  first.className = second.className = "slipbox-card";
  deck.append(first, second);
  space.append(deck);
  stage.append(space);
  document.body.append(stage);
  const activations: readonly string[][] = [];
  const previews: string[] = [];
  const departureChoices: readonly string[][] = [];
  const mutableActivations = activations as string[][];
  let available = true;
  const controller = new LocalBranchViewController({
    activeDocument: document,
    canShowView: () => available,
    placement: () => placement,
    orientation: () => orientation,
    showTooltips: () => showTooltips,
    previewLinksOnHover: () => true,
    setIcon: (control, icon) => {
      const svg = createNamespacedElement("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("data-icon", icon);
      control.append(svg);
    },
    modelForPath: (_path, expandedDepartureId) =>
      expandedDepartureId === null
        ? model
        : { ...model, expandedDepartureId },
    chooseDeparture: async (departures) => {
      (departureChoices as string[][]).push(
        departures.map((departure) => departure.id),
      );
      return departures[1] ?? departures[0] ?? null;
    },
    activate: (targets) => {
      mutableActivations.push(targets.map((target) => target.path));
    },
    preview: (_event, _target, destination) => {
      previews.push(destination.path);
    },
    runAfterEditing: (_reason, action) => void action(),
  });
  controller.attach(first, "b.md", stage, space);
  return {
    window,
    document,
    first,
    second,
    stage,
    space,
    controller,
    activations,
    previews,
    departureChoices,
    setAvailable: (value: boolean) => { available = value; },
  };
}

describe("local Branch View controller", () => {
  test("widens within the Deck stage and caps at the layout maximum", () => {
    const ownerWidth = 548;
    const stageWidth = 900;
    const subject = fixture(MODEL, ownerWidth, stageWidth, false, "below", "horizontal");
    const root = subject.space.querySelector<HTMLElement>(
      ".slipbox-local-branch-view",
    );

    assert.equal(root?.style.width, "852px");
    assert.equal(root?.style.maxHeight, "");
    assert.equal(
      root?.querySelector<HTMLElement>(".slipbox-local-branch-header")
        ?.style.right,
      "152px",
    );
    assert.equal(localBranchTrayWidth(ownerWidth, 500), ownerWidth);
    assert.equal(localBranchTrayWidth(ownerWidth, 1_200), 900);
    assert.equal(localBranchTrayWidth(ownerWidth, 0), ownerWidth);
  });

  test("renders six stable movement slots with unavailable controls disabled", () => {
    const subject = fixture();
    const root = subject.space.querySelector(".slipbox-local-branch-view");
    assert.notEqual(root, null);
    assert.equal(root?.querySelectorAll(".slipbox-local-branch-control-slot").length, 6);
    assert.equal(root?.querySelectorAll("button.slipbox-local-branch-control").length, 6);
    assert.equal(
      root?.querySelectorAll("button.slipbox-local-branch-control:disabled").length,
      4,
    );
    const backward = root?.querySelector<HTMLElement>(
      "[data-movement='backward'] button",
    );
    const labelId = backward?.getAttribute("aria-labelledby") ?? "";
    assert.equal(
      subject.document.getElementById(labelId)?.textContent,
      "Move backward on strand",
    );
    assert.deepEqual(
      Array.from(root?.querySelectorAll(".slipbox-local-branch-control svg") ?? [])
        .map((icon) => icon.getAttribute("data-icon")),
      [
        "corner-left-up",
        "corner-left-down",
        "git-fork",
        "chevrons-up",
        "arrow-down",
        "arrow-up",
      ],
    );
    assert.equal(
      root?.querySelector(".slipbox-local-branch-toggle svg")
        ?.getAttribute("data-icon"),
      "git-branch",
    );
  });

  test("uses only the Obsidian tooltip on branch controls", () => {
    const subject = fixture(MODEL, 520, 900, true);
    const button = subject.space.querySelector<HTMLElement>(
      "[data-movement='backward'] button",
    );

    assert.equal(button?.getAttribute("aria-label"), "Move backward on strand");
    assert.equal(button?.getAttribute("data-tooltip-position"), "bottom");
    assert.equal(button?.getAttribute("title"), null);
  });

  test("names Branch View containers without visual tooltip attributes", () => {
    const subject = fixture();
    const containers = [
      [".slipbox-local-branch-view", "Local branch view"],
      [".slipbox-local-branch-toolbar", "Branch navigation"],
    ] as const;

    for (const [selector, label] of containers) {
      const container = subject.space.querySelector<HTMLElement>(selector);
      const labelId = container?.getAttribute("aria-labelledby") ?? "";
      assert.equal(container?.getAttribute("aria-label"), null);
      assert.equal(container?.getAttribute("title"), null);
      assert.equal(container?.getAttribute("data-tooltip-position"), null);
      assert.equal(subject.document.getElementById(labelId)?.textContent, label);
    }
  });

  test("uses one movement icon and passes every destination to the chooser path", () => {
    const subject = fixture({
      ...MODEL,
      navigation: {
        ...MODEL.navigation,
        explicit: [
          {
            id: "explicit:first",
            movement: "explicit",
            label: "First supplementary branch",
            targets: [{ path: "x.md", address: "1x", title: "First" }],
          },
          {
            id: "explicit:second",
            movement: "explicit",
            label: "Second supplementary branch",
            targets: [{ path: "y.md", address: "1y", title: "Second" }],
          },
        ],
      },
    });
    const slot = subject.space.querySelector("[data-movement='explicit']");

    assert.equal(slot?.querySelectorAll("button").length, 1);
    slot?.querySelector<HTMLButtonElement>("button")?.click();
    assert.deepEqual(subject.activations, [["x.md", "y.md"]]);
  });

  test("keeps one stable overlay when the Deck owner changes", () => {
    const subject = fixture();
    const root = subject.space.querySelector(".slipbox-local-branch-view");
    subject.controller.attach(subject.second, "c.md", subject.stage, subject.space);
    assert.equal(subject.first.querySelector(".slipbox-local-branch-view"), null);
    assert.equal(subject.second.querySelector(".slipbox-local-branch-view"), null);
    assert.equal(subject.space.querySelector(".slipbox-local-branch-view"), root);
    assert.equal(subject.document.querySelectorAll(".slipbox-local-branch-view").length, 1);
  });

  test("activates controls and exact graph nodes structurally", () => {
    const subject = fixture();
    subject.space.querySelector<HTMLButtonElement>(
      "[data-movement='backward'] button",
    )?.click();
    const node = subject.space.querySelector<SVGElement>(
      "[data-focus-id='node:a.md']",
    );
    node?.dispatchEvent(new subject.window.MouseEvent("mouseover", {
      bubbles: true,
    }) as unknown as Event);
    node?.dispatchEvent(new subject.window.MouseEvent("click", {
      bubbles: true,
    }) as unknown as Event);
    assert.deepEqual(subject.activations, [["a.md"], ["a.md"]]);
    assert.deepEqual(subject.previews, ["a.md"]);
  });

  test("supports keyboard node activation without visual tooltips", () => {
    const subject = fixture();
    const node = subject.space.querySelector<SVGElement>(
      "[data-focus-id='node:a.md']",
    );
    node?.dispatchEvent(new subject.window.KeyboardEvent("keydown", {
      bubbles: true,
      key: "Enter",
    }) as unknown as Event);
    assert.deepEqual(subject.activations, [["a.md"]]);
    assert.equal(subject.space.querySelector("title"), null);
    assert.match(svgLabel(node), /a\.md/);
  });

  for (const placement of ["below", "left"] as const) {
    test(`keeps supplementary labels clear of cards, gaps and one another when ${placement}`, () => {
      const addresses = ["0", "1", "2", "02", "10", "20", "30", "40", "50", "60", "70", "80", "90"];
      const cards = addresses.map((address) => branchNode(address + ".md", address));
      const subject = fixture({
        ...MODEL,
        activePath: "1.md",
        activeAddress: "1",
        strands: [{
          ...MODEL.strands[0]!,
          nodes: fixtureNodes(cards),
          selectedPath: "1.md",
        }, {
          id: "inserted",
          role: "departure",
          nodes: fixtureNodes([branchNode("1a.md", "1a"), branchNode("1b.md", "1b")]),
          selectedPath: "1a.md",
          knownBeginning: true,
          knownEnd: true,
          connection: { fromPath: "1.md", toPath: "1a.md", kind: "inferred" },
        }],
        relationships: ["20", "30", "90"].map((address, index) => ({
          id: "explicit:" + address,
          fromStrandId: "current",
          toStrandId: "current",
          fromPath: "1.md",
          toPath: address + ".md",
          kind: "explicit",
          label: ["the supplement", "second branch", "a long supplementary label"][index]!,
        })),
      }, 420, 460, true, placement);
      const graph = subject.space.querySelector("svg.slipbox-local-branch-graph")!;
      const labels = Array.from(graph.querySelectorAll(".slipbox-local-branch-edge-label text"));
      assert.equal(labels.length, 3);
      assert.ok(labels.some((label) =>
        label.textContent === (placement === "left" ? "the sup..." : "the supplement")
      ));
      assert.ok(labels.some((label) => label.textContent?.endsWith("...")));
      assert.ok(graph.querySelectorAll(".slipbox-local-branch-edge-label tspan").length === 0);
      const routes = Array.from(graph.querySelectorAll("path.is-explicit"));
      assert.equal(routes.length, 3);
      const axis = placement === "left" ? 0 : 1;
      const inferred = graph.querySelector("line.is-inferred")!;
      const coordinate = placement === "left" ? "x" : "y";
      const source = Number(inferred.getAttribute(coordinate + "1"));
      const inserted = Number(inferred.getAttribute(coordinate + "2"));
      assert.ok(Math.abs(Math.abs(source - inserted) - 57.2) < 1e-9);
      const tracks = routes.map((route) => {
        const path = route.getAttribute("d")!;
        const points = path.match(/-?[\d.]+,-?[\d.]+/g)!.map((p) => Number(p.split(",")[axis]));
        assert.equal(points[0], source);
        assert.equal(points.at(-1), source);
        // All control points must lie on the opposite side to the inserted branch.
        assert.ok(points.slice(1, -1).every((p) => (p - source) * (inserted - source) < 0));
        return points[1];
      });
      assert.equal(new Set(tracks).size, 3);
      assert.ok(graph.querySelector(".slipbox-local-branch-gap"));
      assert.ok(Array.from(graph.querySelectorAll("title")).some((title) =>
        title.textContent === "a long supplementary label"
      ));
      assertLabelsClear(graph);
      subject.controller.disconnect();
    });
  }

  test("four numbered branches beside the Deck use the same step as cards along a strand", () => {
    const source = branchNode("57,2,25.md", "57,2,25");
    const current = { ...MODEL.strands[0]!, nodes: fixtureNodes([source]), selectedPath: source.path };
    const departures = [["f", "4"], ["a", "1"], ["b", "2"], ["d", "3"]] as const;
    const subject = fixture({
      ...MODEL, activePath: source.path, activeAddress: source.address,
      strands: [current, ...departures.map(([suffix, label]) => {
        const address = source.address + suffix;
        const target = branchNode(address + ".md", address);
        return {
          ...current, id: address, role: "departure" as const,
          nodes: fixtureNodes([target]), selectedPath: target.path,
          connection: { fromPath: source.path, toPath: target.path, kind: "explicit" as const, label },
        };
      })],
    }, 520, 900, false, "left");
    const graph = subject.space.querySelector("svg.slipbox-local-branch-graph")!;
    const centres = Array.from(graph.querySelectorAll("circle"), (circle) => Number(circle.getAttribute("cx")));
    const labels = Array.from(graph.querySelectorAll(".slipbox-local-branch-edge-label rect"));
    assert.equal(centres.length, 5);
    assert.equal(labels.length, 4);
    for (const [i, label] of labels.entries()) {
      assert.equal(Number(label.getAttribute("width")), 18);
      assert.ok(Math.abs(centres[i]! - centres[i + 1]! - 57.2) < 1e-9);
    }
    assertLabelsClear(graph);
    subject.controller.disconnect();
  });

  test("a nearby diagonal stub keeps its click target clear of a compact label", () => {
    const target = branchNode("c.md", "1c");
    const branch = {
      ...MODEL.strands[0]!, id: "c", role: "departure" as const,
      nodes: fixtureNodes([target]), selectedPath: target.path,
      connection: { fromPath: "a.md", toPath: target.path, kind: "explicit" as const, label: "1" },
    };
    const subject = fixture({ ...MODEL, strands: [...MODEL.strands, branch] }, 520, 900, false, "left");
    const graph = subject.space.querySelector("svg.slipbox-local-branch-graph")!;
    const hit = graph.querySelector(".slipbox-local-branch-stub-hit")!;
    const label = graph.querySelector(".slipbox-local-branch-edge-label rect")!;
    const right = Number(label.getAttribute("x")) + Number(label.getAttribute("width"));
    // The invisible click target is an 18 px stroke at 45 degrees.
    assert.ok(right < Number(hit.getAttribute("x2")) - 9 * Math.SQRT1_2);
    assertLabelsClear(graph);
    subject.controller.disconnect();
  });

  test("draws inter-strand connections as straight lines", () => {
    const target = branchNode("c.md", "1c");
    const subject = fixture({
      ...MODEL,
      strands: [
        MODEL.strands[0]!,
        {
          id: "departure:explicit:b.md:c.md",
          role: "departure",
          nodes: fixtureNodes([target]),
          selectedPath: target.path,
          knownBeginning: true,
          knownEnd: true,
          connection: {
            fromPath: "b.md",
            toPath: target.path,
            kind: "explicit",
          },
        },
      ],
    });

    assert.notEqual(
      subject.space.querySelector("line.slipbox-local-branch-edge.is-explicit"),
      null,
    );
    assert.equal(
      subject.space.querySelector("path.slipbox-local-branch-edge.is-explicit"),
      null,
    );
  });

  test("distinguishes the current strand, higher context and the single active card", () => {
    const parent: LocalBranchNode = {
      ...branchNode("parent.md", "1"),
      departures: [{
        id: "departure:explicit:parent.md:a.md",
        kind: "explicit",
        label: "child",
        target: { path: "a.md", address: "1a", title: "Child" },
      }],
    };
    const subject = fixture({
      ...MODEL,
      strands: [{
        id: "higher",
        role: "higher",
        nodes: fixtureNodes([parent, branchNode("peer.md", "2", 1)]),
        selectedPath: "parent.md",
        knownBeginning: true,
        knownEnd: true,
        connection: { fromPath: "parent.md", toPath: "a.md", kind: "explicit", label: "child" },
      }, MODEL.strands[0]!],
    });
    const graph = subject.space.querySelector(".slipbox-local-branch-graph")!;
    assert.equal(graph.querySelectorAll(".slipbox-local-branch-node.is-active").length, 1);
    assert.equal(graph.querySelector("[aria-current=true]")?.getAttribute("data-focus-id"), "node:b.md");
    assert.equal(graph.querySelectorAll("[data-strand=current] .slipbox-local-branch-node").length, 2);
    assert.equal(graph.querySelectorAll("[data-strand=higher] .slipbox-local-branch-node").length, 2);
    assert.ok(graph.querySelector(".is-continuation[data-strand=current]"));
    assert.ok(graph.querySelector(".is-continuation[data-strand=higher]"));
    assert.ok(graph.querySelector(".is-explicit.is-parent-link"));
    assert.equal(graph.querySelector("[data-focus-id='stub:parent.md']"), null);
    assert.ok(graph.querySelector("[data-focus-id='stub:peer.md']"));
    subject.controller.disconnect();
  });

  test("draws higher-to-current inferred and explicit connections", () => {
    for (const kind of ["inferred", "explicit"] as const) {
      const parent = branchNode("parent.md", "1");
      const current = branchNode("child.md", "1a");
      const subject = fixture({
        ...MODEL,
        activePath: current.path,
        activeAddress: current.address,
        strands: [
          {
            id: `higher:${kind}:parent.md`,
            role: "higher",
            nodes: fixtureNodes([parent]),
            selectedPath: parent.path,
            knownBeginning: true,
            knownEnd: true,
            connection: {
              fromPath: parent.path,
              toPath: current.path,
              kind,
            },
          },
          {
            id: "current",
            role: "current",
            nodes: fixtureNodes([current]),
            selectedPath: current.path,
            knownBeginning: true,
            knownEnd: true,
          },
        ],
      });

      assert.notEqual(
        subject.space.querySelector(
          `line.slipbox-local-branch-edge.is-${kind}`,
        ),
        null,
      );
    }
  });

  test("draws and activates a supplementary relationship to an existing row", () => {
    const target = branchNode("target.md", "1/5");
    const source = branchNode("source.md", "1/4.1");
    const subject = fixture({
      ...MODEL,
      activePath: source.path,
      activeAddress: source.address,
      relationships: [{
        id: "departure:explicit:source.md:target.md",
        fromStrandId: "current",
        toStrandId: "higher",
        fromPath: source.path,
        toPath: target.path,
        kind: "explicit",
        label: "1/5",
      }],
      strands: [
        {
          id: "higher",
          role: "higher",
          nodes: fixtureNodes([target]),
          selectedPath: target.path,
          knownBeginning: false,
          knownEnd: false,
        },
        {
          id: "current",
          role: "current",
          // A higher strand may also share a path with the current interval.
          // The relationship still has to use the target in the higher strand.
          nodes: fixtureNodes([source, target]),
          selectedPath: source.path,
          knownBeginning: true,
          knownEnd: true,
        },
      ],
      navigation: {
        ...MODEL.navigation,
        explicit: [{
          id: "explicit:source.md:target.md",
          movement: "explicit",
          label: "Enter supplementary branch 1/5",
          targets: [{
            path: target.path,
            address: target.address,
            title: target.title,
            alias: "1/5",
          }],
        }],
      },
    });
    const edge = subject.space.querySelector<SVGLineElement>(
      "line.slipbox-local-branch-edge.is-explicit",
    );
    const sourceCircle = subject.space.querySelector<SVGCircleElement>(
      "[data-focus-id='node:source.md'] circle",
    );
    const targetCircle = subject.space.querySelector<SVGCircleElement>(
      "[data-focus-id='node:target.md'] circle",
    );

    assert.equal(edge?.getAttribute("x1"), sourceCircle?.getAttribute("cx"));
    assert.equal(edge?.getAttribute("y1"), sourceCircle?.getAttribute("cy"));
    assert.equal(edge?.getAttribute("x2"), targetCircle?.getAttribute("cx"));
    assert.equal(edge?.getAttribute("y2"), targetCircle?.getAttribute("cy"));
    assert.equal(
      subject.space.querySelector(
        ".slipbox-local-branch-edge-label text",
      )?.textContent,
      "1/5",
    );
    assertLabelsClear(subject.space.querySelector("svg.slipbox-local-branch-graph")!);
    const text = subject.space.querySelector(".slipbox-local-branch-edge-label text");
    const midpoint = (Number(edge?.getAttribute("x1")) + Number(edge?.getAttribute("x2"))) / 2;
    assert.equal(Number(text?.getAttribute("x")), midpoint);
    subject.space.querySelector<HTMLButtonElement>(
      "[data-movement='explicit'] button",
    )?.click();
    assert.deepEqual(subject.activations, [[target.path]]);
  });

  test("points higher-context stubs up and all other stubs down", () => {
    const subject = fixture({
      ...MODEL,
      strands: [{
        id: "higher",
        role: "higher",
        nodes: fixtureNodes([branchNode("higher.md", "1", 1)]),
        selectedPath: "higher.md",
        knownBeginning: true,
        knownEnd: true,
      }, ...MODEL.strands],
    });

    for (const [path, verticalDirection] of [
      ["higher.md", -1],
      ["a.md", 1],
    ] as const) {
      const line = subject.space.querySelector<SVGLineElement>(
        `[data-focus-id='stub:${path}'] .slipbox-local-branch-stub-line`,
      );
      const deltaX = Number(line?.getAttribute("x2")) -
        Number(line?.getAttribute("x1"));
      const deltaY = Number(line?.getAttribute("y2")) -
        Number(line?.getAttribute("y1"));

      assert.equal(deltaX > 0, true);
      assert.equal(Math.sign(deltaY), verticalDirection);
      assert.equal(Math.abs(deltaX - Math.abs(deltaY)) < 1e-9, true);
      assert.equal(Math.abs(Math.hypot(deltaX, deltaY) - 12) < 1e-9, true);
    }
  });

  test("keeps the branch-stub hit target outside the node", () => {
    const subject = fixture();
    const node = subject.space.querySelector<SVGCircleElement>(
      "[data-focus-id='node:a.md'] circle",
    );
    const visual = subject.space.querySelector<SVGLineElement>(
      "[data-focus-id='stub:a.md'] .slipbox-local-branch-stub-line",
    );
    const hit = subject.space.querySelector<SVGLineElement>(
      "[data-focus-id='stub:a.md'] .slipbox-local-branch-stub-hit",
    );
    const centerX = Number(node?.getAttribute("cx"));
    const centerY = Number(node?.getAttribute("cy"));
    const hitStartDistance = Math.hypot(
      Number(hit?.getAttribute("x1")) - centerX,
      Number(hit?.getAttribute("y1")) - centerY,
    );

    assert.equal(
      hitStartDistance > Number(node?.getAttribute("r")),
      true,
    );
    assert.equal(hit?.getAttribute("stroke-linecap"), "butt");
    assert.equal(visual?.getAttribute("pointer-events"), "none");
  });

  test("wraps node addresses onto two balanced lines", () => {
    const address = "57,2,25";
    const path = "long.md";
    const subject = fixture({
      ...MODEL,
      activePath: path,
      activeAddress: address,
      strands: [{
        ...MODEL.strands[0]!,
        nodes: fixtureNodes([branchNode(path, address)]),
        selectedPath: path,
      }],
    });
    const node = subject.space.querySelector<SVGElement>(
      `[data-focus-id='node:${path}']`,
    );
    const spans = node === null
      ? []
      : Array.from(node.querySelectorAll("tspan"));

    assert.deepEqual(spans.map((span) => span.textContent), ["57,", "2,25"]);
    assert.equal(spans[0]?.getAttribute("y"), "43.5");
    assert.equal(spans[1]?.getAttribute("y"), "52.5");
    assert.match(svgLabel(node), /57,2,25/);
  });

  test("elides overlong wrapped addresses from the beginning", () => {
    const address = "123456789012345";
    const path = "very-long.md";
    const subject = fixture({
      ...MODEL,
      activePath: path,
      activeAddress: address,
      strands: [{
        ...MODEL.strands[0]!,
        nodes: fixtureNodes([branchNode(path, address)]),
        selectedPath: path,
      }],
    });
    const node = subject.space.querySelector<SVGElement>(
      `[data-focus-id='node:${path}']`,
    );
    const lines = node === null
      ? []
      : Array.from(node.querySelectorAll("tspan"))
        .map((span) => span.textContent);

    assert.deepEqual(lines, ["…7890", "12345"]);
    assert.match(svgLabel(node), /123456789012345/);
  });

  test("renders omitted runs as a counted ellipsis slot", () => {
    const nodes = Array.from({ length: 12 }, (_, index) =>
      branchNode(`${index}.md`, String(index))
    );
    const subject = fixture({
      ...MODEL,
      activePath: "5.md",
      activeAddress: "5",
      strands: [{
        ...MODEL.strands[0]!,
        nodes: fixtureNodes(nodes),
        selectedPath: "5.md",
      }],
    }, 240, 360);
    const gap = subject.space.querySelector<SVGElement>(
      ".slipbox-local-branch-gap",
    );
    const focusId = gap?.getAttribute("data-focus-id") ?? "";

    assert.match(svgLabel(gap), /Show \d+ omitted cards/);
    assert.match(
      gap?.querySelector(".slipbox-local-branch-gap-count")?.textContent ?? "",
      /^\d+$/,
    );
    assert.equal(
      gap?.querySelector(".slipbox-local-branch-gap-ellipsis")?.textContent,
      "…",
    );
    const compactScroller = subject.space.querySelector<HTMLElement>(
      ".slipbox-local-branch-scroller",
    );
    if (compactScroller !== null) {
      compactScroller.scrollLeft = 137;
    }
    gap?.dispatchEvent(new subject.window.KeyboardEvent("keydown", {
      bubbles: true,
      key: "Enter",
    }) as unknown as Event);
    assert.equal(
      subject.space.querySelector(`[data-focus-id='${focusId}']`),
      null,
    );
    const graph = subject.space.querySelector<SVGElement>(
      ".slipbox-local-branch-graph",
    );
    const expandedScroller = subject.space.querySelector<HTMLElement>(
      ".slipbox-local-branch-scroller",
    );
    assert.equal(Number(graph?.getAttribute("width")) > 312, true);
    assert.notEqual(expandedScroller, compactScroller);
    assert.equal(expandedScroller?.scrollLeft, 137);
  });

  test("expands one hidden departure and chooses when several exist", async () => {
    const owner = branchNode("a.md", "1a");
    const first = {
      id: "departure:inferred:1a",
      kind: "inferred" as const,
      label: "Inserted branch",
      target: { path: "a1.md", address: "1a1", title: "First" },
    };
    const second = {
      id: "departure:explicit:a.md:x.md",
      kind: "explicit" as const,
      label: "Supplementary branch x",
      target: { path: "x.md", address: "9", title: "Second" },
    };
    const subject = fixture({
      ...MODEL,
      strands: [{
        ...MODEL.strands[0]!,
        nodes: fixtureNodes([{ ...owner, departures: [first, second] }, branchNode("b.md", "1b")]),
      }],
    });
    const stub = subject.space.querySelector<SVGElement>(
      "[data-focus-id='stub:a.md']",
    );
    assert.match(svgLabel(stub), /inserted/);
    assert.match(svgLabel(stub), /supplementary/);
    stub?.dispatchEvent(new subject.window.MouseEvent("click", {
      bubbles: true,
    }) as unknown as Event);
    await Promise.resolve();
    assert.deepEqual(subject.departureChoices, [[first.id, second.id]]);
    assert.equal(
      subject.space.querySelector("[data-focus-id='stub:a.md']")
        ?.classList.contains("is-expanded"),
      true,
    );
  });

  test("keeps one visibility override while the control rail changes owners", () => {
    const subject = fixture();
    const toggle = subject.space.querySelector<HTMLButtonElement>(
      ".slipbox-local-branch-toggle",
    );

    assert.equal(toggle?.getAttribute("aria-pressed"), "true");
    assert.equal(
      subject.document.getElementById(
        toggle?.getAttribute("aria-labelledby") ?? "",
      )?.textContent,
      "Hide Branch View",
    );
    toggle?.click();
    assert.equal(subject.space.querySelector(".slipbox-local-branch-graph"), null);
    assert.equal(subject.space.querySelector(".slipbox-local-branch-toolbar"), null);
    assert.equal(
      subject.space.querySelector(".slipbox-local-branch-view")?.getAttribute("hidden"),
      null,
    );
    subject.controller.attach(subject.second, "c.md", subject.stage, subject.space);
    assert.equal(subject.space.querySelector(".slipbox-local-branch-graph"), null);
    assert.equal(
      subject.space.querySelector(".slipbox-local-branch-toggle")
        ?.getAttribute("aria-pressed"),
      "false",
    );
    assert.equal(
      subject.document.getElementById(
        subject.space.querySelector(".slipbox-local-branch-toggle")
          ?.getAttribute("aria-labelledby") ?? "",
      )?.textContent,
      "Show Branch View",
    );
  });

  test("removes the controls while disabled and starts shown when re-enabled", () => {
    const subject = fixture();
    subject.space.querySelector<HTMLButtonElement>(
      ".slipbox-local-branch-toggle",
    )?.click();
    assert.equal(subject.space.querySelector(".slipbox-local-branch-graph"), null);

    subject.setAvailable(false);
    subject.controller.refresh();
    const root = subject.space.querySelector<HTMLElement>(
      ".slipbox-local-branch-view",
    );
    assert.equal(root?.hidden, true);
    assert.equal(root?.querySelector(".slipbox-local-branch-toggle"), null);

    subject.controller.toggleVisibility();
    subject.setAvailable(true);
    subject.controller.refresh();
    assert.notEqual(subject.space.querySelector(".slipbox-local-branch-graph"), null);
    assert.equal(
      subject.space.querySelector(".slipbox-local-branch-toggle")
        ?.getAttribute("aria-pressed"),
      "true",
    );
  });

  test("hides cleanly when no branch model is enabled", () => {
    const subject = fixture();
    subject.setAvailable(false);
    subject.controller.refresh();
    const root = subject.space.querySelector<HTMLElement>(
      ".slipbox-local-branch-view",
    );
    assert.equal(root?.hidden, true);
    assert.equal(root?.childElementCount, 1);
    assert.equal(root?.firstElementChild?.className, "slipbox-visually-hidden");
    assert.equal(root?.querySelector(".slipbox-local-branch-header"), null);
    assert.equal(root?.querySelector(".slipbox-local-branch-graph"), null);
  });
});

test("left Branch View transforms stub hit targets with their visible lines", () => {
  const subject = fixture(MODEL, 840, 600, false, "left");
  const root = subject.space.querySelector<HTMLElement>(".slipbox-local-branch-view");
  assert.equal(root?.dataset.placement, "left");
  const line = root?.querySelector(".slipbox-local-branch-stub-line");
  const hit = root?.querySelector(".slipbox-local-branch-stub-hit");
  assert.ok(line && hit);
  const dx = Number(line.getAttribute("x2")) - Number(line.getAttribute("x1"));
  const dy = Number(line.getAttribute("y2")) - Number(line.getAttribute("y1"));
  const hitDx = Number(hit.getAttribute("x2")) - Number(hit.getAttribute("x1"));
  const hitDy = Number(hit.getAttribute("y2")) - Number(hit.getAttribute("y1"));
  assert.ok(dx < 0 && dy > 0);
  assert.ok(hitDx < 0 && hitDy > 0);
  assert.ok(Math.abs(dx / dy - hitDx / hitDy) < 1e-10);
  const scroller = root?.querySelector<HTMLElement>(".slipbox-local-branch-scroller");
  assert.ok(scroller);
  scroller.scrollTop = 30;
  subject.controller.attach(subject.first, "b.md", subject.stage, subject.space);
  assert.equal(root?.querySelector(".slipbox-local-branch-scroller"), scroller);
  assert.equal(scroller.scrollTop, 30);
  subject.controller.disconnect();
});

test("hidden placement can be temporarily shown using automatic orientation", () => {
  const subject = fixture(MODEL, 840, 600, false, "hidden");
  assert.equal(subject.space.querySelector(".slipbox-local-branch-graph"), null);
  subject.controller.toggleVisibility();
  assert.ok(subject.space.querySelector(".slipbox-local-branch-graph"));
  assert.equal(subject.space.querySelector<HTMLElement>(".slipbox-local-branch-view")?.dataset.placement, "left");
  subject.controller.disconnect();
});

test("SVG controls retain accessible labels without invoking Obsidian HTML tooltips", () => {
  const subject = fixture(MODEL, 840, 600, false, "left");
  const graph = subject.space.querySelector(".slipbox-local-branch-graph");
  assert.ok(graph);
  assert.equal(graph.querySelector("[aria-label]"), null);
  assert.equal(graph.getAttribute("aria-label"), null);
  assert.equal(svgLabel(graph), "Local branch diagram");
  graph.querySelectorAll("[role='button']").forEach((control) => assert.ok(svgLabel(control).length > 0));
  subject.controller.disconnect();
});


test("height-only owner and stage changes reposition Branch View and retain graph scroll", () => {
  const subject = fixture(MODEL, 520, 900, false, "left", "vertical");
  subject.controller.detach();
  let resize = () => {};
  Object.assign(subject.window, { ResizeObserver: class {
    constructor(callback: () => void) { resize = callback; }
    observe() {} disconnect() {}
  } });
  let height = 288;
  let stageHeight = 800;
  Object.defineProperty(subject.first, "offsetHeight", { get: () => height });
  Object.defineProperty(subject.stage, "clientHeight", { get: () => stageHeight });
  subject.controller.attach(subject.first, "b.md", subject.stage, subject.space);
  const root = subject.space.querySelector<HTMLElement>(".slipbox-local-branch-view");
  assert.ok(root);
  const scroller = root.querySelector<HTMLElement>(".slipbox-local-branch-scroller");
  assert.ok(scroller);
  scroller.scrollTop = 37;
  height = 480;
  resize();
  assert.equal(root.style.getPropertyValue("--slipbox-branch-owner-height"), "480px");
  assert.equal(root.querySelector<HTMLElement>(".slipbox-local-branch-scroller")?.scrollTop, 37);
  const viewportHeight = root.querySelector<HTMLElement>(".slipbox-local-branch-scroller")?.style.height;
  stageHeight = 600;
  resize();
  assert.notEqual(root.querySelector<HTMLElement>(".slipbox-local-branch-scroller")?.style.height, viewportHeight);
  assert.equal(root.querySelector<HTMLElement>(".slipbox-local-branch-scroller")?.scrollTop, 37);
  subject.controller.detach();
  void subject.window.happyDOM.abort();
});

for (const orientation of ["horizontal", "vertical"] as const) {
  for (const placement of ["below", "left"] as const) {
    test(`${orientation} ${placement}: Branch View escapes card and Desk stacking contexts`, () => {
      const subject = fixture(MODEL, 520, 900, false, placement, orientation);
      const root = subject.stage.querySelector<HTMLElement>(".slipbox-local-branch-view");
      assert.ok(root);
      assert.equal(subject.first.contains(root), false);
      assert.equal(root.parentElement?.className, "slipbox-local-branch-layer");
      assert.equal(root.parentElement?.parentElement, subject.space);
      subject.controller.disconnect();
      assert.equal(subject.stage.querySelector(".slipbox-local-branch-layer"), null);
      void subject.window.happyDOM.abort();
    });
  }
}

test("overlay tracks owner motion without layout reads, and survives drag cancellation", () => {
  const subject = fixture();
  const layer = subject.space.querySelector<HTMLElement>(".slipbox-local-branch-layer");
  assert.ok(layer);
  const root = layer.firstElementChild;
  const failMeasurement = () => { throw new Error("Motion must not measure layout"); };
  subject.first.getBoundingClientRect = failMeasurement;
  Object.defineProperty(subject.first, "offsetHeight", { get: failMeasurement });
  const control = layer.querySelector<HTMLElement>(".slipbox-local-branch-toggle");
  control?.focus();
  for (const transform of [
    "translate(-50%, -50%) translate(12.25px, -37.5px) rotate(0.2deg) scale(0.97)",
    "translate(-50%, -50%) translate(-70px, 100px) rotate(0deg) scale(1)",
  ]) {
    subject.first.style.transform = transform;
    subject.controller.updatePosition();
    assert.equal(layer.style.transform, transform);
    assert.equal(layer.firstElementChild, root);
    assert.equal(subject.document.activeElement, control);
  }
  subject.first.classList.add("is-dragging-to-desk");
  subject.controller.updatePosition();
  assert.equal(layer.hidden, true);
  subject.first.classList.remove("is-dragging-to-desk");
  subject.controller.updatePosition();
  assert.equal(layer.hidden, false);
  subject.controller.detach();
  subject.controller.updatePosition();
  assert.equal(layer.isConnected, false);
  subject.controller.disconnect();
  void subject.window.happyDOM.abort();
});

test("moving a Branch View to another pane leaves no stale overlay", () => {
  const subject = fixture();
  const layer = subject.space.querySelector(".slipbox-local-branch-layer");
  const space = createHtmlElement(subject.document, "div");
  const stage = createHtmlElement(subject.document, "div");
  stage.append(space);
  subject.document.body.append(stage);
  space.append(subject.second);
  subject.second.setCssProps({ transform: "translate(30px, 40px)" });
  subject.controller.attach(subject.second, "c.md", stage, space);
  assert.equal(subject.space.querySelector(".slipbox-local-branch-layer"), null);
  assert.equal(space.querySelector(".slipbox-local-branch-layer"), layer);
  assert.equal((layer as HTMLElement).style.transform, subject.second.style.transform);
  subject.controller.disconnect();
  void subject.window.happyDOM.abort();
});
