import type { LocalBranchExplicitContext } from "./local-branch-navigation.js";
import {
  buildLocalBranchStrandFamilyIndex,
  type LocalBranchAddressStrand,
} from "./local-branch-strands.js";
import type {
  LocalBranchCard,
  LocalBranchProjectionInput,
  LocalBranchSequence,
} from "./local-branch-types.js";

/** A half-open interval of a family. Subranges share both storage and positions. */
export class BranchCardRange implements LocalBranchSequence<LocalBranchCard> {
  constructor(
    private readonly cards: readonly LocalBranchCard[],
    private readonly positions: ReadonlyMap<string, number>,
    private readonly offset = 0,
    readonly length = cards.length,
  ) {}

  at(index: number): LocalBranchCard | undefined {
    return index >= 0 && index < this.length ? this.cards[this.offset + index] : undefined;
  }

  indexOfPath(path: string): number {
    const position = this.positions.get(path);
    if (position === undefined) return -1;
    const index = position - this.offset;
    return index >= 0 && index < this.length ? index : -1;
  }

  slice(start: number, end = this.length): BranchCardRange {
    return new BranchCardRange(this.cards, this.positions, this.offset + start, end - start);
  }

  /** Skip ranges already shown on other strands, without scanning the family. */
  without(occupied: readonly BranchCardRange[]): LocalBranchSequence<LocalBranchCard> {
    const end = this.offset + this.length;
    const overlaps = occupied.filter((range) =>
      range.cards === this.cards && range.length > 0 && range.offset < end &&
      range.offset + range.length > this.offset
    ).sort((a, b) => a.offset - b.offset);
    if (overlaps.length === 0) return this;

    // A bounded branch can leave cards on both sides of the removed interval.
    const pieces: { start: number; end: number; index: number }[] = [];
    let start = this.offset;
    let length = 0;
    function keepUntil(stop: number): void {
      if (stop <= start) return;
      pieces.push({ start, end: stop, index: length });
      length += stop - start;
    }
    for (const range of overlaps) {
      keepUntil(range.offset);
      start = Math.max(start, range.offset + range.length);
    }
    keepUntil(end);
    return {
      length,
      at: (index) => {
        if (index < 0 || index >= length) return undefined;
        const piece = pieces.find((part) => index < part.index + part.end - part.start);
        return piece && this.cards[piece.start + index - piece.index];
      },
      indexOfPath: (path) => {
        const position = this.positions.get(path);
        if (position === undefined) return -1;
        const piece = pieces.find((part) => position >= part.start && position < part.end);
        return piece === undefined ? -1 : piece.index + position - piece.start;
      },
    };
  }
}

export function explicitDepartureId(source: string, target: string): string {
  return `departure:explicit:${source}:${target}`;
}

export function inferredDepartureId(parent: string, familyId: string): string {
  return `departure:inferred:${parent}:${familyId}`;
}

/** Prepare structural positions once per snapshot, without projecting any nodes. */
export class LocalBranchCards {
  readonly byPath = new Map<string, LocalBranchCard>();
  readonly byAddress = new Map<string, LocalBranchCard[]>();
  readonly families;
  readonly departureOwners = new Map<string, LocalBranchCard>();
  private readonly ranges = new Map<LocalBranchAddressStrand | string, BranchCardRange>();
  private readonly contexts = new Map<string, LocalBranchExplicitContext>();

  constructor(readonly input: LocalBranchProjectionInput) {
    this.families = buildLocalBranchStrandFamilyIndex(input.inferred);
    for (const card of input.cards) {
      this.byPath.set(card.path, card);
      const group = this.byAddress.get(card.address);
      if (group === undefined) this.byAddress.set(card.address, [card]);
      else group.push(card);
    }
    for (const family of this.families.strandsByAddress.values()) {
      if (this.ranges.has(family)) continue;
      // Avoid allocating a separate map for every single-card twig.
      if (family.addresses.length > 1) {
        this.ranges.set(family, this.prepareFamily(family.addresses));
      }
      if (family.parentAddress === null) continue;
      const owner = this.byAddress.get(family.parentAddress)?.[0];
      if (owner !== undefined) {
        this.departureOwners.set(inferredDepartureId(owner.address, family.id), owner);
      }
    }
    for (const [path, branches] of input.explicit.outgoingBySourcePath) {
      const owner = this.byPath.get(path);
      if (owner === undefined) continue;
      for (const branch of branches) {
        this.departureOwners.set(explicitDepartureId(path, branch.targetPath), owner);
      }
    }
  }

  family(address: string): BranchCardRange {
    // When inference is disabled only duplicate-address peers are on the same strand.
    const key = this.families.strandsByAddress.get(address) ?? address;
    const existing = this.ranges.get(key);
    if (existing !== undefined) return existing;
    const peers = this.prepareFamily([address]);
    this.ranges.set(key, peers);
    return peers;
  }

  forCard(active: LocalBranchCard) {
    const siblings = this.family(active.address);
    const direct = this.input.explicit.parentByTargetPath.get(active.path);
    const context = direct === undefined
      ? this.contexts.get(active.address) ?? null
      : { branch: direct, targetPath: active.path };
    return { siblings, context };
  }

  private prepareFamily(addresses: readonly string[]): BranchCardRange {
    const cards: LocalBranchCard[] = [];
    const positions = new Map<string, number>();
    let context: LocalBranchExplicitContext | undefined;
    for (const address of addresses) {
      // The first targeted peer wins for other duplicates and later addresses.
      let targeted = false;
      for (const card of this.byAddress.get(address) ?? []) {
        positions.set(card.path, cards.length);
        cards.push(card);
        if (!targeted) {
          const branch = this.input.explicit.parentByTargetPath.get(card.path);
          if (branch !== undefined) {
            context = { branch, targetPath: card.path };
            targeted = true;
          }
        }
      }
      if (context !== undefined) this.contexts.set(address, context);
    }
    return new BranchCardRange(cards, positions);
  }
}
