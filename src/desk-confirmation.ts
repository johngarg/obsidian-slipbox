import { pileSequence, type DeskState } from "./desk-state.js";

/** Check the affected cards even if the pile names in the prompt stayed the same.
 * Browsing, moving a pile on screen and re-indexing leave the targets unchanged. */
export function returnTargetsChanged(before: DeskState, after: DeskState): boolean {
  const targets = (state: DeskState) => state.piles.flatMap((pile) => {
    const paths = pileSequence(pile)
      .filter((card) => card.kind === "filed")
      .map((card) => card.cardRef);
    return paths.length === 0 ? [] : [{ id: pile.id, name: pile.name, paths }];
  });
  return before !== after && JSON.stringify(targets(before)) !== JSON.stringify(targets(after));
}

export function mergeTargetsChanged(
  before: DeskState,
  after: DeskState,
  sourceId: string,
  targetId: string,
): boolean {
  const targets = (state: DeskState) => [sourceId, targetId].map((id) => {
    const pile = state.piles.find((candidate) => candidate.id === id);
    return pile === undefined ? null : {
      name: pile.name,
      unfiled: state.unfiledPileId === id,
      cards: pileSequence(pile).map(({ cardRef, kind }) => [cardRef, kind]),
    };
  });
  return before !== after && JSON.stringify(targets(before)) !== JSON.stringify(targets(after));
}
