import type { ExplicitBranch } from "./branch-links.js";
import {
  buildLocalBranchNavigation,
  type LocalBranchExplicitContext,
} from "./local-branch-navigation.js";
import {
  explicitDepartureId,
  inferredDepartureId,
  LocalBranchCards,
  type BranchCardRange,
} from "./local-branch-cards.js";
import type {
  LocalBranchCard,
  LocalBranchDeparture,
  LocalBranchModel,
  LocalBranchNode,
  LocalBranchProjectionInput,
  LocalBranchRelationship,
  LocalBranchStrand,
  LocalBranchStrandRole,
} from "./local-branch-types.js";

export { localBranchTargets } from "./local-branch-navigation.js";
export type {
  LocalBranchCard,
  LocalBranchDeparture,
  LocalBranchModel,
  LocalBranchModelInput,
  LocalBranchMovement,
  LocalBranchNavigationGroup,
  LocalBranchNode,
  LocalBranchProjectionInput,
  LocalBranchRelationship,
  LocalBranchStrand,
  LocalBranchTarget
} from "./local-branch-types.js";

/** Reuses structural lookups and the most recent unexpanded local model. */
export class LocalBranchProjector {
  private readonly cards: LocalBranchCards;
  private cachedBasePath: string | null = null;
  private cachedBaseModel: LocalBranchModel | null = null;

  constructor(input: LocalBranchProjectionInput) {
    this.cards = new LocalBranchCards(input);
  }

  modelForPath(
    activePath: string,
    expandedDepartureId: string | null = null,
  ): LocalBranchModel | null {
    if (activePath !== this.cachedBasePath) {
      this.cachedBasePath = activePath;
      this.cachedBaseModel = buildBaseModel(this.cards, activePath);
    }
    const base = this.cachedBaseModel;
    return base === null || expandedDepartureId === null
      ? base
      : expandDeparture(this.cards, base, expandedDepartureId);
  }
}

export interface LocalBranchProjectorCacheInput {
  readonly snapshot: object;
  readonly titleSource: string;
  readonly titleProperty: string;
  readonly create: () => LocalBranchProjector;
}

/** Invalidates prepared card/title data only when its semantic source changes. */
export class LocalBranchProjectorCache {
  private snapshot: object | null = null;
  private titleSource = "";
  private titleProperty = "";
  private projector: LocalBranchProjector | null = null;

  projectorFor(input: LocalBranchProjectorCacheInput): LocalBranchProjector {
    if (
      this.projector === null ||
      this.snapshot !== input.snapshot ||
      this.titleSource !== input.titleSource ||
      this.titleProperty !== input.titleProperty
    ) {
      this.snapshot = input.snapshot;
      this.titleSource = input.titleSource;
      this.titleProperty = input.titleProperty;
      this.projector = input.create();
    }
    return this.projector;
  }
}

function buildBaseModel(
  cards: LocalBranchCards,
  activePath: string,
): LocalBranchModel | null {
  const active = cards.byPath.get(activePath);
  if (active === undefined) return null;

  const { siblings, context } = cards.forCard(active);
  const interval = context === null ? null : explicitContextInterval(cards, context);
  const root = cards.input.inferred.nodesByAddress.get(active.address)?.parentAddress === null;
  const currentCards = interval?.cards ?? siblings;
  const current = strand(
    cards,
    "current",
    "current",
    currentCards,
    activePath,
    context !== null || !root,
    interval?.knownEnd ?? !root,
  );
  const higher = buildHigherStrand(cards, active, context, currentCards);
  const baseStrands = higher === null ? [current] : [higher, current];
  const definitions = departureDefinitions(cards, active);
  const departures = projectDepartures(
    cards, active, current.id, baseStrands, definitions,
  );
  return {
    activePath,
    activeAddress: active.address,
    strands: [...baseStrands, ...departures.strands],
    relationships: departures.relationships,
    expandedDepartureId: null,
    navigation: buildLocalBranchNavigation({
      modelInput: cards.input,
      cardsByPath: cards.byPath,
      cardsByAddress: cards.byAddress,
      active,
      currentCards,
      explicitContext: context,
      inferredDepartures: definitions
        .filter((departure) => departure.kind === "inferred")
        .map(departureForDefinition),
    }),
  };
}

function expandDeparture(
  cards: LocalBranchCards,
  base: LocalBranchModel,
  departureId: string,
): LocalBranchModel {
  const owner = cards.departureOwners.get(departureId);
  if (
    owner === undefined || owner.path === base.activePath ||
    base.strands.some((row) => row.id === departureId) ||
    base.relationships.some((edge) => edge.id === departureId)
  ) return base;
  const source = containingStrand(base.strands, owner.path);
  if (source === undefined) return base;
  const departure = departureDefinitions(cards, owner)
    .find((definition) => definition.id === departureId);
  if (departure === undefined) return base;

  const expanded = projectDepartures(
    cards, owner, source.id, base.strands, [departure], false,
  );
  return {
    ...base,
    strands: [...base.strands, ...expanded.strands],
    relationships: [...base.relationships, ...expanded.relationships],
    expandedDepartureId: departureId,
  };
}

function buildHigherStrand(
  cards: LocalBranchCards,
  active: LocalBranchCard,
  context: LocalBranchExplicitContext | null,
  current: BranchCardRange,
): LocalBranchStrand | null {
  const inferred = cards.input.inferred.nodesByAddress;
  const parentAddress = inferred.get(active.address)?.parentAddress;
  const source = context !== null
    ? cards.byPath.get(context.branch.sourcePath)
    : parentAddress == null ? undefined : cards.byAddress.get(parentAddress)?.[0];
  if (source === undefined) return null;

  const root = inferred.get(source.address)?.parentAddress === null;
  return {
    ...strand(
      cards,
      context === null ? `higher:inferred:${source.address}` : `higher:explicit:${source.path}`,
      "higher",
      cards.family(source.address),
      source.path,
      !root,
      !root,
    ),
    connection: context === null
      ? { fromPath: source.path, toPath: current.at(0)?.path ?? active.path, kind: "inferred" }
      : { fromPath: source.path, toPath: context.targetPath, kind: "explicit", label: context.branch.label },
  };
}

function containingStrand(strands: readonly LocalBranchStrand[], path: string) {
  return strands.find((row) => row.nodes.indexOfPath(path) >= 0);
}

function projectDepartures(
  cards: LocalBranchCards,
  active: LocalBranchCard,
  sourceStrandId: string,
  visibleStrands: readonly LocalBranchStrand[],
  definitions: readonly DepartureDefinition[],
  includeDepartures = true,
) {
  const strands: LocalBranchStrand[] = [];
  const relationships: LocalBranchRelationship[] = [];
  // Sibling departures partition a family. Only duplicate starts can share a row.
  const rowByStart = new Map<string, string>();
  for (const departure of definitions) {
    const target = departure.target.path;
    const existing = containingStrand(visibleStrands, target)?.id ??
      rowByStart.get(departure.target.address);
    const connection = {
      fromPath: active.path,
      toPath: target,
      kind: departure.kind,
      ...(departure.edgeLabel === undefined ? {} : { label: departure.edgeLabel }),
    };
    if (existing !== undefined) {
      relationships.push({
        id: departure.id,
        fromStrandId: sourceStrandId,
        toStrandId: existing,
        ...connection,
      });
    } else {
      rowByStart.set(departure.target.address, departure.id);
      strands.push({
        ...strand(
          cards,
          departure.id,
          "departure",
          departure.cards,
          target,
          true,
          departure.knownEnd,
          includeDepartures,
        ),
        connection,
      });
    }
  }
  return { strands, relationships };
}

interface DepartureDefinition {
  readonly id: string;
  readonly kind: "inferred" | "explicit";
  readonly description: string;
  readonly edgeLabel?: string;
  readonly target: LocalBranchCard;
  readonly cards: BranchCardRange;
  readonly knownEnd: boolean;
}

interface ExplicitDepartureStart {
  readonly branch: ExplicitBranch;
  readonly target: LocalBranchCard;
  readonly siblings: BranchCardRange;
  readonly index: number;
  readonly hasKnownEnd: boolean;
}

function departureDefinitions(
  cards: LocalBranchCards,
  source: LocalBranchCard,
): readonly DepartureDefinition[] {
  const starts = explicitDepartureStarts(cards, source.path);
  const families = cards.families.childStrandsByParentAddress.get(source.address) ?? [];
  const inferred: DepartureDefinition[] = [];
  for (const family of families) {
    const first = family.addresses[0];
    if (first === undefined) continue;
    const siblings = cards.family(first);
    const end = starts.reduce((limit, start) =>
      start.siblings === siblings ? Math.min(limit, start.index) : limit, siblings.length);
    const target = siblings.at(0);
    if (end === 0 || target === undefined) continue;
    inferred.push({
      id: inferredDepartureId(source.address, family.id),
      kind: "inferred",
      description: "Inserted branch",
      target,
      cards: siblings.slice(0, end),
      knownEnd: true,
    });
  }
  const explicit = starts.map((start): DepartureDefinition => ({
    id: explicitDepartureId(source.path, start.target.path),
    kind: "explicit",
    description: `Supplementary branch ${start.branch.label}`,
    edgeLabel: start.branch.label,
    target: start.target,
    ...explicitStrandInterval(start, starts),
  }));
  return [...inferred, ...explicit];
}

function explicitDepartureStarts(
  cards: LocalBranchCards,
  sourcePath: string,
): readonly ExplicitDepartureStart[] {
  return (cards.input.explicit.outgoingBySourcePath.get(sourcePath) ?? [])
    .flatMap((branch) => {
      const target = cards.byPath.get(branch.targetPath);
      if (target === undefined) return [];
      const targetNode = cards.input.inferred.nodesByAddress.get(target.address);
      const siblings = cards.family(target.address);
      // A boundary always includes every exact-address peer in Deck order.
      const firstPeer = cards.byAddress.get(target.address)?.[0] ?? target;
      return [{
        branch,
        target,
        siblings,
        index: siblings.indexOfPath(firstPeer.path),
        hasKnownEnd: targetNode !== undefined && targetNode.parentAddress !== null,
      }];
    });
}

function explicitContextInterval(
  cards: LocalBranchCards,
  context: LocalBranchExplicitContext,
) {
  const starts = explicitDepartureStarts(cards, context.branch.sourcePath);
  const start = starts.find((candidate) =>
    candidate.target.path === context.targetPath &&
    candidate.branch.sourceOrder === context.branch.sourceOrder
  );
  if (start !== undefined) return explicitStrandInterval(start, starts);

  // A stale parent without a matching outgoing assertion can still bound the start.
  const target = cards.byPath.get(context.targetPath);
  if (target === undefined) return null;
  const siblings = cards.family(target.address);
  const firstPeer = cards.byAddress.get(target.address)?.[0] ?? target;
  return { cards: siblings.slice(siblings.indexOfPath(firstPeer.path)), knownEnd: undefined };
}

function explicitStrandInterval(
  start: ExplicitDepartureStart,
  starts: readonly ExplicitDepartureStart[],
) {
  const end = starts.reduce(
    (limit, candidate) =>
      candidate.siblings === start.siblings && candidate.index > start.index
        ? Math.min(limit, candidate.index)
        : limit,
    start.siblings.length,
  );
  return {
    cards: start.siblings.slice(start.index, end),
    knownEnd: end < start.siblings.length || start.hasKnownEnd,
  };
}

function strand(
  cards: LocalBranchCards,
  id: string,
  role: LocalBranchStrandRole,
  range: BranchCardRange,
  selectedPath: string,
  knownBeginning: boolean,
  knownEnd: boolean,
  includeDepartures = true,
): LocalBranchStrand {
  return {
    id,
    role,
    nodes: {
      length: range.length,
      indexOfPath: (path) => range.indexOfPath(path),
      at(index): LocalBranchNode | undefined {
        const card = range.at(index);
        if (card === undefined) return undefined;
        const peers = cards.byAddress.get(card.address) ?? [card];
        const duplicateIndex = index - range.indexOfPath(peers[0]?.path ?? card.path);
        return {
          ...card,
          duplicateIndex,
          duplicateCount: peers.length,
          departures: includeDepartures
            ? departureDefinitions(cards, card)
              .filter((departure) => departure.kind === "explicit" || duplicateIndex === 0)
              .map(departureForDefinition)
            : [],
        };
      },
    },
    selectedPath,
    knownBeginning,
    knownEnd,
  };
}

function departureForDefinition(
  departure: DepartureDefinition,
): LocalBranchDeparture {
  return {
    id: departure.id,
    kind: departure.kind,
    label: departure.description,
    target: targetForCard(departure.target, departure.edgeLabel),
  };
}

function targetForCard(
  card: LocalBranchCard,
  alias?: string,
): LocalBranchDeparture["target"] {
  return {
    path: card.path,
    address: card.address,
    title: card.title,
    ...(alias === undefined ? {} : { alias }),
  };
}
