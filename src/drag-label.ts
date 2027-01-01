const POINTER_OFFSET_PX = 14;
const WINDOW_MARGIN_PX = 8;

/** The name of a dragged card beside the pointer, where the card itself is not shown. */
export class DragLabel {
  private element: HTMLElement | null = null;

  show(document: Document, text: string, x: number, y: number): void {
    this.element ??= document.body.createDiv({
      cls: "slipbox-drag-label",
      text,
      attr: { "aria-hidden": "true" },
    });
    // The sidebar is usually at the window's edge, where the label would be cut off.
    const { offsetWidth, offsetHeight, win } = this.element;
    const rightmost = win.innerWidth - offsetWidth - WINDOW_MARGIN_PX;
    const below = y + POINTER_OFFSET_PX;
    const fitsBelow = below + offsetHeight + WINDOW_MARGIN_PX <= win.innerHeight;
    this.element.setCssProps({
      left: `${Math.max(WINDOW_MARGIN_PX, Math.min(x + POINTER_OFFSET_PX, rightmost))}px`,
      top: `${fitsBelow ? below : y - POINTER_OFFSET_PX - offsetHeight}px`,
    });
  }

  remove(): void {
    this.element?.remove();
    this.element = null;
  }
}
