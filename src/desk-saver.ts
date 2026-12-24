import type { SavedDesk } from "./desk-storage.js";
import type { PluginDataWriteResult } from "./plugin-data-writer.js";

export interface DeskSaverEnvironment {
  current(): SavedDesk;
  /** Write all plugin data, including `beginWrite()`. */
  write(): Promise<unknown>;
  schedule(callback: () => void, delayMs: number): unknown;
  cancelScheduled(handle: unknown): void;
}

export interface DeskWrite {
  readonly desk: SavedDesk | null;
  finish(result: PluginDataWriteResult): void;
}

const SAVE_DELAY_MS = 400;

/**
 * Decide which piles go into the shared plugin data.
 *
 * Settings and bookmarks live in the same file, so each of their writes must
 * carry the piles too. Unless the user has changed a pile, that is the last
 * saved copy: a device that has only been opened must not replace piles that
 * another device arranged more recently.
 */
export class DeskSaver {
  private changes = 0;
  private savedChanges = 0;
  private timer: unknown = null;

  constructor(
    private saved: SavedDesk | null,
    private readonly environment: DeskSaverEnvironment,
  ) {}

  /** True while a change has not reached the disk, including after a failure. */
  get pending(): boolean {
    return this.changes > this.savedChanges;
  }

  changed(): void {
    this.changes += 1;
    this.cancelTimer();
    this.timer = this.environment.schedule(() => {
      this.timer = null;
      void this.flush();
    }, SAVE_DELAY_MS);
  }

  async flush(): Promise<void> {
    this.cancelTimer();
    if (this.pending) {
      await this.environment.write();
    }
  }

  beginWrite(): DeskWrite {
    if (this.pending) {
      this.saved = this.environment.current();
    }
    const written = this.changes;
    return {
      desk: this.saved,
      finish: (result) => {
        if (result === "saved") {
          this.savedChanges = Math.max(this.savedChanges, written);
        }
      },
    };
  }

  /** Adopt piles saved elsewhere, unless a local change is still waiting. */
  accept(saved: SavedDesk): boolean {
    if (this.pending) {
      return false;
    }
    this.saved = saved;
    return true;
  }

  /** A queued refresh may outlive either a local edit or a newer reload. */
  isCurrent(saved: SavedDesk): boolean {
    return this.saved === saved && !this.pending;
  }

  private cancelTimer(): void {
    if (this.timer !== null) {
      this.environment.cancelScheduled(this.timer);
      this.timer = null;
    }
  }
}
