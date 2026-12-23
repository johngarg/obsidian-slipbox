import { cardMotionStyle, type CardMotionStyle, type DeckGeometry } from "./deck-motion.js";
import type { DeckMotionOrigin, DeckRenderTransition } from "./deck-render-window.js";

export interface DeckPan {
  readonly x: number;
  readonly y: number;
}

export interface DeckSelectionMotion {
  readonly from: DeckPan;
  readonly to: DeckPan;
  readonly geometry: DeckGeometry;
}

/** Interrupted transitions start from the last displayed pose, never a stale target. */
export class DeckTransition {
  private origins = new Map<string, CardMotionStyle>();
  private displayed = new Map<string, CardMotionStyle>();
  private startedAt: number | null = null;
  private selection: DeckSelectionMotion | null = null;
  private panning = false;
  private sourceLayouts: readonly DeckMotionOrigin[] = [];
  private displayedAt = 0;
  private duration = 0;
  private wheelStart: { position: number; anchor: number } | null = null;

  get followingWheel(): boolean {
    return this.wheelStart !== null;
  }

  startWheel(position: number, anchor: number): void {
    // A click can leave the viewport far from the new selection mid-pan.
    this.wheelStart = { position, anchor: Math.abs(position - anchor) < 1 ? anchor : Math.round(position) };
  }

  /** Restarting at a fractional offset must not reopen half a card on the first pixel.
   * Interpolate from the resting gap to the next whole card in either direction. */
  gapPosition(position: number, anchor: number): number {
    const start = this.wheelStart;
    if (!start) return anchor;
    const distance = position - start.position;
    const end = start.anchor + Math.sign(distance);
    if (distance === 0) return start.anchor;
    if (Math.abs(position - start.anchor) >= 1) return position;
    return start.anchor + distance / Math.abs(end - start.position);
  }

  begin(now: number, selection: DeckSelectionMotion | null = null): void {
    this.wheelStart = null;
    if (selection !== null) {
      const progress = this.selection === null ? 1 : this.progress(this.displayedAt, this.duration);
      // Combine equal layouts and discard only contributions below floating-point
      // precision, so rapid interrupted clicks do not build recursive histories.
      const layouts = [...this.sourceLayouts.map((origin) => ({
        geometry: origin.geometry, weight: origin.weight * (1 - progress),
      })), { geometry: selection.geometry, weight: progress }];
      const merged = new Map<string, DeckMotionOrigin>();
      for (const origin of layouts) {
        if (origin.weight <= Number.EPSILON) continue;
        const key = `${origin.geometry.anchorIndex}:${origin.geometry.viewportPosition}:${origin.geometry.gapPosition ?? ""}`;
        merged.set(key, { geometry: origin.geometry, weight: origin.weight + (merged.get(key)?.weight ?? 0) });
      }
      this.sourceLayouts = [...merged.values()];
    } else {
      this.sourceLayouts = [];
    }
    this.origins = new Map(this.displayed);
    this.startedAt = now;
    this.selection = selection;
    this.panning = selection !== null;
  }

  private progress(now: number, duration: number): number {
    const progress = this.startedAt === null || duration <= 0 ? 1
      : Math.min(1, Math.max(0, (now - this.startedAt) / duration));
    return 1 - (1 - progress) ** 3;
  }

  pose(path: string, target: CardMotionStyle, now: number, duration: number, cardIndex?: number): CardMotionStyle {
    const from = this.origins.get(path) ?? (this.selection !== null && cardIndex !== undefined
      ? this.sourcePose(cardIndex) : undefined);
    const t = this.progress(now, duration);
    const pose = from === undefined || t === 1 ? target : {
      along: from.along + (target.along - from.along) * t,
      across: from.across + (target.across - from.across) * t,
      rotation: from.rotation + (target.rotation - from.rotation) * t,
      scale: target.scale,
      opacity: from.opacity + (target.opacity - from.opacity) * t,
    };
    this.displayed.set(path, pose);
    this.displayedAt = now;
    this.duration = duration;
    return pose;
  }

  private sourcePose(cardIndex: number): CardMotionStyle {
    const pose = { along: 0, across: 0, rotation: 0, scale: 1, opacity: 0 };
    for (const { geometry, weight } of this.sourceLayouts) {
      const source = cardMotionStyle({ ...geometry, cardIndex });
      pose.along += source.along * weight;
      pose.across += source.across * weight;
      pose.rotation += source.rotation * weight;
      pose.opacity += source.opacity * weight;
    }
    return pose;
  }

  /** Pan and card poses share the same clock and easing, including interruption. */
  pan(now: number, duration: number): DeckPan | null {
    if (!this.panning || this.selection === null) return null;
    const { from, to } = this.selection;
    const t = this.progress(now, duration);
    if (t === 1) this.panning = false;
    return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
  }

  get panTarget(): DeckPan | null {
    return this.panning ? this.selection?.to ?? null : null;
  }

  cancelPan(): void {
    this.panning = false;
  }

  /** Wheel displacement follows the gesture; only changes to the stack still ease. */
  scrollBy(pixels: number): void {
    this.startedAt = null;
    this.origins.clear();
    for (const [path, pose] of this.displayed) {
      this.displayed.set(path, { ...pose, along: pose.along - pixels });
    }
    // Direct manipulation interrupts a click's return to its reading position.
    // Keep mounted poses, but stop seeding new cards from that old viewport.
    this.selection = null;
    this.sourceLayouts = [];
    this.panning = false;
  }

  rendering(now: number, duration: number): DeckRenderTransition | undefined {
    return this.selection !== null && this.active(now, duration)
      ? { source: this.selection.geometry, origins: this.sourceLayouts, progress: this.progress(now, duration) }
      : undefined;
  }

  active(now: number, duration: number): boolean {
    return this.startedAt !== null && now - this.startedAt < duration;
  }

  displayedPose(path: string): CardMotionStyle | undefined {
    return this.displayed.get(path);
  }

  retain(paths: ReadonlySet<string>): void {
    for (const path of this.displayed.keys()) if (!paths.has(path)) this.displayed.delete(path);
    for (const path of this.origins.keys()) if (!paths.has(path)) this.origins.delete(path);
  }

  reset(): void {
    this.wheelStart = null;
    this.origins.clear(); this.displayed.clear(); this.startedAt = null;
    this.selection = null; this.panning = false;
    this.sourceLayouts = []; this.displayedAt = 0; this.duration = 0;
  }
}
