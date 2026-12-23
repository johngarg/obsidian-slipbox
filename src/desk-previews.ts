import { Component, MarkdownRenderer, type App, type TFile } from "obsidian";
import type { CardLinkPresenter } from "./card-link-presenter.js";
import type { DeskViewHost } from "./desk-view.js";
import { applyRenderedBranchLinkOutlines } from "./rendered-branch-links.js";
import { applyRenderedLinkAccessibility } from "./rendered-link-interactions.js";

const MAX_ACTIVE_PREVIEWS = 4;

interface Preview {
  readonly path: string;
  readonly file: TFile;
  readonly card: HTMLElement;
  readonly done?: () => void;
  mounted?: { element: HTMLElement; component: Component };
}

/** One queue per Desk. A slot covers both the body read and Markdown postprocessing. */
export class DeskPreviews {
  private readonly cards = new Map<string, Preview>();
  private readonly priority = new Set<Preview>();
  private readonly visible = new Set<Preview>();
  private focused: Preview | undefined;
  private observer: IntersectionObserver | null = null;
  private active = 0;

  constructor(
    private readonly app: App,
    private readonly host: DeskViewHost,
    private readonly links: CardLinkPresenter,
  ) {}

  observe(stage: HTMLElement): void {
    const Observer = stage.ownerDocument.defaultView?.IntersectionObserver;
    if (Observer === undefined) return;
    this.observer = new Observer((entries) => {
      for (const { target, isIntersecting } of entries) {
        const preview = this.cards.get(target.getAttribute("data-card-ref") ?? "");
        if (preview?.card !== target || preview.mounted !== undefined) continue;
        if (isIntersecting) this.visible.add(preview);
        else this.visible.delete(preview);
      }
      this.drain();
    }, { root: stage });
  }

  add(card: HTMLElement, file: TFile, expanded: boolean, priority: boolean): void {
    const preview = { path: file.path, file, card };
    this.cards.set(file.path, preview);
    if (priority) this.priority.add(preview);
    else if (expanded && this.observer !== null) this.observer.observe(card);
    else this.visible.add(preview);
  }

  // This registry includes unrendered previews but excludes viewed placeholders.
  cardForPath(path: string): HTMLElement | undefined {
    return this.cards.get(path)?.card;
  }

  prioritize(path: string): void {
    const preview = this.cards.get(path);
    // Holding a navigation key should not queue every off-screen card we pass.
    this.focused = preview?.mounted === undefined ? preview : undefined;
    this.drain();
  }

  async rerender(file: TFile): Promise<void> {
    const previous = this.cards.get(file.path);
    // Deferred previews will already read the latest body when they become visible.
    if (previous?.mounted === undefined) return;
    this.unmount(previous);
    await new Promise<void>((done) => {
      const next = { path: file.path, file, card: previous.card, done };
      this.cards.set(file.path, next);
      this.priority.add(next);
      this.drain();
    });
  }

  drain(): void {
    while (this.active < MAX_ACTIVE_PREVIEWS) {
      const next = this.focused ?? this.priority.values().next().value ?? this.visible.values().next().value;
      if (next === undefined) return;
      this.focused = undefined;
      this.priority.delete(next);
      this.visible.delete(next);
      this.observer?.unobserve(next.card);
      this.active++;
      void this.render(next).finally(() => {
        this.active--;
        next.done?.();
        this.drain();
      });
    }
  }

  private async render(preview: Preview): Promise<void> {
    const { path, file, card } = preview;
    const current = () => this.cards.get(path) === preview && file.path === path;
    if (!current()) return;
    const element = card.createDiv({ cls: "slipbox-desk-card-preview markdown-rendered" });
    const component = new Component();
    preview.mounted = { element, component };
    try {
      component.load();
      this.links.attach(element, path, "desk-rendered-link");
      const body = await this.host.index.readBody(file);
      if (!current()) return;
      await MarkdownRenderer.render(this.app, body, element, path, component);
      if (!current()) return;
      this.links.outline(element, file);
      applyRenderedLinkAccessibility(
        element,
        this.host.settings.followLinksFromCards,
        this.host.settings.showTooltips,
      );
    } catch {
      if (current()) element.setText("Preview unavailable");
    }
  }

  refreshBranchLinkOutlines(): void {
    for (const { path, mounted } of this.cards.values()) {
      if (mounted === undefined) continue;
      const file = this.host.index.fileAtPath(path);
      if (file !== undefined) {
        this.links.outline(mounted.element, file);
      } else {
        applyRenderedBranchLinkOutlines(mounted.element, { enabled: false, links: [] });
      }
    }
  }

  private unmount(preview: Preview): void {
    // Postprocessors may still hold the old element. Never reuse it for a new render.
    preview.mounted?.element.remove();
    preview.mounted?.component.unload();
    preview.done?.();
  }

  remove(path: string): void {
    const preview = this.cards.get(path);
    if (!preview) return;
    this.cards.delete(path);
    this.observer?.unobserve(preview.card);
    if (this.focused === preview) this.focused = undefined;
    this.priority.delete(preview);
    this.visible.delete(preview);
    this.unmount(preview);
  }

  clear(): void {
    this.observer?.disconnect();
    this.observer = null;
    this.focused = undefined;
    this.priority.clear();
    this.visible.clear();
    for (const preview of this.cards.values()) this.unmount(preview);
    this.cards.clear();
    // In-flight reads cannot be cancelled. They release their slots in finally.
  }
}
