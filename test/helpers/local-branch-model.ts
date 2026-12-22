import {
  LocalBranchProjector,
  type LocalBranchModel,
  type LocalBranchModelInput,
  type LocalBranchNode,
  type LocalBranchStrand,
} from "../../src/local-branch-model.js";

export function buildLocalBranchModel(
  input: LocalBranchModelInput,
): LocalBranchModel | null {
  const projector = new LocalBranchProjector({
    cards: input.cards,
    inferred: input.inferred,
    explicit: input.explicit,
  });
  return projector.modelForPath(
    input.activePath,
    input.expandedDepartureId ?? null,
  );
}

export function fixtureNodes(nodes: readonly LocalBranchNode[]): LocalBranchStrand["nodes"] {
  return {
    length: nodes.length,
    at: (index) => nodes[index],
    indexOfPath: (path) => nodes.findIndex((node) => node.path === path),
  };
}
