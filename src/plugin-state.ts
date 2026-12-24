import {
  normalizeBookmarks,
  type DeckBookmark,
} from "./bookmarks.js";
import { normalizeSavedDesk, type SavedDesk } from "./desk-storage.js";
import {
  DEFAULT_SETTINGS,
  SLIPBOX_DATA_SCHEMA_VERSION,
  normalizeSettings,
  type SlipboxSettings,
} from "./settings.js";
import { isRecord } from "./value-utils.js";

export interface SlipboxPluginState {
  readonly bookmarks: readonly DeckBookmark[];
  /**
   * Absent when no pile has been saved. Releases without saved piles leave it
   * out too, so its absence never means that the Desk is empty.
   */
  readonly desk?: SavedDesk;
}

export interface SlipboxPluginData {
  readonly schemaVersion: number;
  readonly settings: SlipboxSettings;
  readonly state: SlipboxPluginState;
}

export interface LoadedSlipboxPluginData {
  readonly data: SlipboxPluginData;
  readonly reset: boolean;
}

export const DEFAULT_STATE: SlipboxPluginState = {
  bookmarks: [],
};

export const DEFAULT_DATA: SlipboxPluginData = {
  schemaVersion: SLIPBOX_DATA_SCHEMA_VERSION,
  settings: DEFAULT_SETTINGS,
  state: DEFAULT_STATE,
};

export function normalizePluginState(value: unknown): SlipboxPluginState {
  if (!isRecord(value)) {
    return DEFAULT_STATE;
  }
  const desk = normalizeSavedDesk(value.desk);
  return {
    bookmarks: normalizeBookmarks(value.bookmarks),
    ...(desk === null ? {} : { desk }),
  };
}

/** Read data in the current schema, or return null for anything else. */
export function currentPluginData(value: unknown): SlipboxPluginData | null {
  return isRecord(value) && value.schemaVersion === SLIPBOX_DATA_SCHEMA_VERSION
    ? {
      schemaVersion: SLIPBOX_DATA_SCHEMA_VERSION,
      settings: normalizeSettings(value.settings),
      state: normalizePluginState(value.state),
    }
    : null;
}

/**
 * Load the canonical schema or reset an earlier beta while retaining only
 * path-based bookmarks and piles. Markdown files and their frontmatter are never part
 * of plugin data and are therefore unaffected by this boundary.
 */
export function loadPluginData(value: unknown): LoadedSlipboxPluginData {
  if (!isRecord(value)) {
    return { data: DEFAULT_DATA, reset: false };
  }
  const current = currentPluginData(value);
  if (current !== null) {
    return { data: current, reset: false };
  }

  const state = isRecord(value.state)
    ? normalizePluginState(value.state)
    : DEFAULT_STATE;
  return {
    data: {
      schemaVersion: SLIPBOX_DATA_SCHEMA_VERSION,
      settings: DEFAULT_SETTINGS,
      state,
    },
    reset: true,
  };
}
