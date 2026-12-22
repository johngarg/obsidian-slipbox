import type { ExplicitBranchIndex } from "./branch-links.js";
import type { InferredStructureIndex } from "./inferred-structure.js";

export type LocalBranchEdgeKind = "continuation" | "inferred" | "explicit";
export type LocalBranchStrandRole = "higher" | "current" | "departure";

export interface LocalBranchCard {
  readonly path: string;
  readonly address: string;
  readonly title: string;
}

export interface LocalBranchNode {
  readonly path: string;
  readonly address: string;
  readonly title: string;
  readonly duplicateIndex: number;
  readonly duplicateCount: number;
  readonly departures: readonly LocalBranchDeparture[];
}

export interface LocalBranchDeparture {
  readonly id: string;
  readonly kind: "inferred" | "explicit";
  readonly label: string;
  readonly target: LocalBranchTarget;
}

export interface LocalBranchConnection {
  readonly fromPath: string;
  readonly toPath: string;
  readonly kind: Exclude<LocalBranchEdgeKind, "continuation">;
  readonly label?: string;
}

export interface LocalBranchRelationship extends LocalBranchConnection {
  readonly id: string;
  readonly fromStrandId: string;
  readonly toStrandId: string;
}

/** Positions are relative to the strand, including any compacted intervals. */
export interface LocalBranchSequence<T> {
  readonly length: number;
  at(index: number): T | undefined;
  indexOfPath(path: string): number;
}

export interface LocalBranchStrand {
  readonly id: string;
  readonly role: LocalBranchStrandRole;
  readonly nodes: LocalBranchSequence<LocalBranchNode>;
  readonly selectedPath: string;
  readonly knownBeginning: boolean;
  readonly knownEnd: boolean;
  readonly connection?: LocalBranchConnection;
}

export type LocalBranchMovement =
  | "backward"
  | "forward"
  | "beginning"
  | "inferred"
  | "explicit"
  | "higher";

export interface LocalBranchTarget {
  readonly path: string;
  readonly address: string;
  readonly title: string;
  readonly alias?: string;
}

export interface LocalBranchNavigationGroup {
  readonly id: string;
  readonly movement: LocalBranchMovement;
  readonly label: string;
  readonly targets: readonly LocalBranchTarget[];
}

export interface LocalBranchModel {
  readonly activePath: string;
  readonly activeAddress: string;
  readonly strands: readonly LocalBranchStrand[];
  readonly relationships: readonly LocalBranchRelationship[];
  readonly expandedDepartureId: string | null;
  readonly navigation: Readonly<Record<
    LocalBranchMovement,
    readonly LocalBranchNavigationGroup[]
  >>;
}

export interface LocalBranchModelInput {
  readonly activePath: string;
  readonly cards: readonly LocalBranchCard[];
  readonly inferred: InferredStructureIndex;
  readonly explicit: ExplicitBranchIndex;
  readonly expandedDepartureId?: string | null;
}

export type LocalBranchProjectionInput = Omit<
  LocalBranchModelInput,
  "activePath" | "expandedDepartureId"
>;
