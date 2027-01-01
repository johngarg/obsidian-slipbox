/** Dimensions shared by Branch View's layout and its SVG controls, in px. */
export const NODE_RADIUS = 19;
export const SLOT_WIDTH = NODE_RADIUS * 2 + 19.2;
export const GAP_HALF_WIDTH = 27;
export const GAP_HALF_HEIGHT = 15;
export const BRANCH_STUB_LENGTH = 12;
export const BRANCH_STUB_HIT_EXTENSION = 10;

// The diagonal hit target has an 18 px stroke with a flat end.
export const STUB_REACH = Math.ceil(
  (NODE_RADIUS + BRANCH_STUB_LENGTH + BRANCH_STUB_HIT_EXTENSION + 9) * Math.SQRT1_2,
);
