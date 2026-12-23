import { Menu, setIcon } from "obsidian";
import { getResizeObserver } from "./dom.js";

import {
  cardHeaderVisibleActionCount,
  enabledCardHeaderActions,
  type CardHeaderActionContext,
  type CardHeaderActionPresentation,
} from "./card-header-actions.js";
import { setCardTooltip } from "./card-tooltip.js";
import {
  preventPointerActivatedButtonFocus,
  releasePointerActivatedButtonFocus,
} from "./pointer-button-focus.js";
import type {
  CardHeaderButtonSettings,
  SlipboxAction,
} from "./settings.js";

export interface CardHeaderButtonRenderOptions {
  readonly container: HTMLElement;
  readonly deferLayout?: boolean;
  readonly context: CardHeaderActionContext;
  readonly settings: CardHeaderButtonSettings;
  readonly buttonClass: string;
  readonly showTooltips: boolean;
  readonly tooltipPlacement: "bottom" | "top";
  readonly run: (action: SlipboxAction) => void;
}

interface RenderedAction {
  readonly presentation: CardHeaderActionPresentation;
  readonly button: HTMLButtonElement;
}

export class CardHeaderButtonController {
  private readonly rendered: readonly RenderedAction[];
  private readonly moreButton: HTMLButtonElement;
  private static readonly batches = new WeakMap<Window, {
    pending: Set<CardHeaderButtonController>;
    frame: number;
  }>();
  private observer: ResizeObserver | null = null;
  private active = false;
  private lastWidth = -1;
  private parentWidth = -1;
  private overflowed: readonly RenderedAction[] = [];

  constructor(private readonly options: CardHeaderButtonRenderOptions) {
    options.container.addClass("is-awaiting-layout");
    this.rendered = enabledCardHeaderActions(
      options.settings,
      options.context,
    ).map((presentation) => ({
      presentation,
      button: this.renderButton(presentation),
    }));
    this.moreButton = this.renderMoreButton();
    if (!options.deferLayout) this.activate();
  }

  activate(): void {
    if (this.active) return;
    this.active = true;
    const { container } = this.options;
    const Observer = getResizeObserver(container.win);
    if (Observer !== null) {
      this.observer = new Observer(() => this.scheduleLayout());
      this.observer.observe(container);
      if (container.parentElement) this.observer.observe(container.parentElement);
    }
    this.scheduleLayout();
  }

  disconnect(): void {
    this.active = false;
    this.observer?.disconnect();
    this.observer = null;
    const win = this.options.container.win;
    const batch = CardHeaderButtonController.batches.get(win);
    if (batch?.pending.delete(this) && batch.pending.size === 0) {
      win.cancelAnimationFrame(batch.frame);
      CardHeaderButtonController.batches.delete(win);
    }
  }

  private renderButton(
    presentation: CardHeaderActionPresentation,
  ): HTMLButtonElement {
    const button = this.options.container.createEl("button", {
      cls: [
        "clickable-icon slipbox-card-header-action",
        this.options.buttonClass,
      ].join(" "),
      attr: {
        type: "button",
        "data-slipbox-action": presentation.action,
      },
    });
    setIcon(button, presentation.icon);
    setCardTooltip(button, presentation.label, this.options.showTooltips, {
      placement: this.options.tooltipPlacement,
      delay: 250,
    });
    if (presentation.pressed !== undefined) {
      button.setAttr("aria-pressed", String(presentation.pressed));
      button.toggleClass("is-pressed", presentation.pressed);
    }
    button.toggleClass("is-warning", presentation.warning === true);
    button.addEventListener("pointerdown", (event) =>
      preventPointerActivatedButtonFocus(event));
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.options.run(presentation.action);
      releasePointerActivatedButtonFocus(button, event);
    });
    return button;
  }

  private renderMoreButton(): HTMLButtonElement {
    const button = this.options.container.createEl("button", {
      cls: `clickable-icon slipbox-card-header-action slipbox-card-actions-more ${this.options.buttonClass}`,
      attr: {
        type: "button",
      },
    });
    setIcon(button, "ellipsis");
    setCardTooltip(button, "More card actions", this.options.showTooltips, {
      placement: this.options.tooltipPlacement,
      delay: 250,
    });
    button.hidden = true;
    button.addEventListener("pointerdown", (event) =>
      preventPointerActivatedButtonFocus(event));
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const menu = Menu.forEvent(event);
      for (const { presentation, button: actionButton } of this.overflowed) {
        menu.addItem((item) => {
          item
            .setTitle(actionButton.getAttribute("aria-label") ?? presentation.label)
            .setIcon(presentation.icon)
            .setWarning(presentation.warning === true)
            .onClick(() => this.options.run(presentation.action));
        });
      }
      menu.showAtMouseEvent(event);
    });
    return button;
  }

  private scheduleLayout(): void {
    if (!this.active) return;
    const win = this.options.container.win;
    const batches = CardHeaderButtonController.batches;
    let batch = batches.get(win);
    if (!batch) {
      const pending = new Set<CardHeaderButtonController>();
      const frame = win.requestAnimationFrame(() => {
        batches.delete(win);
        CardHeaderButtonController.fit([...pending]);
      });
      batch = { pending, frame };
      batches.set(win, batch);
    }
    batch.pending.add(this);
  }

  // Group writes and reads across headers. Revealing one overflow button at
  // a time used to force two synchronous layouts for each card in a pile.
  private static fit(headers: CardHeaderButtonController[]): void {
    const changed = headers.filter(header => {
      const { container } = header.options;
      return container.clientWidth !== header.lastWidth ||
        container.parentElement?.clientWidth !== header.parentWidth;
    });
    for (const header of changed) {
      for (const { button } of header.overflowed) button.hidden = false;
      header.moreButton.hidden = true;
    }
    const sizes = changed.map(header => header.layout());
    for (const size of sizes) {
      if (size?.overflow) size.header.moreButton.hidden = false;
    }
    const counts = sizes.map(size => size?.overflow
      ? cardHeaderVisibleActionCount(size.widths, size.header.moreButton.offsetWidth, size.gap, size.available)
      : size?.widths.length);
    sizes.forEach((size, i) => {
      if (size) size.header.applyCount(counts[i] ?? 0);
    });
    // ResizeObserver also reports our own visibility changes. Cache the
    // resulting widths, including the narrower row after items were hidden.
    for (const size of sizes) {
      if (!size) continue;
      const { header } = size;
      const { container } = header.options;
      header.lastWidth = container.clientWidth;
      header.parentWidth = container.parentElement?.clientWidth ?? 0;
    }
  }

  private layout() {
    const container = this.options.container;
    const available = container.clientWidth;
    if (available <= 0 && this.rendered.length > 0) {
      // A pane hidden during a resize must refit when its old width returns.
      this.lastWidth = -1;
      return null;
    }
    const style = container.win.getComputedStyle(container);
    const rawGap = style?.columnGap === "normal" ? "0" : style?.columnGap;
    const gap = Number.parseFloat(rawGap ?? "0") || 0;
    const widths = this.rendered.map(({ button }) => button.offsetWidth);
    const overflow = cardHeaderVisibleActionCount(widths, 0, gap, available) < widths.length;
    return { header: this, widths, gap, available, overflow };
  }

  private applyCount(visibleCount: number): void {
    for (let index = visibleCount; index < this.rendered.length; index += 1) {
      this.rendered[index]?.button.toggleAttribute("hidden", true);
    }
    this.overflowed = this.rendered.slice(visibleCount);
    this.options.container.removeClass("is-awaiting-layout");
  }
}

export function renderCardHeaderButtons(
  options: CardHeaderButtonRenderOptions,
): CardHeaderButtonController {
  return new CardHeaderButtonController(options);
}
