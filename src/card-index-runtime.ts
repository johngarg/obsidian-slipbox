import { CardIndex, type VaultCardIndex } from "./card-index.js";
import type { CardIndexConfig } from "./card-index-config.js";
import {
  IndexRefreshCoordinator,
  type AfterIndexReconcile,
  type IndexRefreshBatch,
  type IndexRefreshRequest,
} from "./index-refresh-coordinator.js";

export interface CardIndexRuntimeEnvironment {
  reconcile(snapshot: VaultCardIndex): void;
  publish(reason: IndexRefreshBatch["reason"]): Promise<void>;
  schedule(callback: () => void, delayMs: number): unknown;
  cancelScheduled(handle: unknown): void;
  reportBackgroundError(error: unknown): void;
}

/** Own the only publication path for the shared CardIndex snapshot. */
export class CardIndexRuntime {
  private readonly coordinator: IndexRefreshCoordinator;
  private needsBuild = true;

  constructor(
    readonly index: CardIndex,
    environment: CardIndexRuntimeEnvironment,
  ) {
    this.coordinator = new IndexRefreshCoordinator({
      delayMs: 80,
      schedule: (callback, delayMs) => environment.schedule(callback, delayMs),
      cancelScheduled: (handle) => environment.cancelScheduled(handle),
      run: async (batch) => {
        try {
          if (this.needsBuild) {
            // A new event during reconciliation must invalidate this build.
            this.needsBuild = false;
            const snapshot = this.index.buildSnapshot();
            this.index.publish(snapshot);
            environment.reconcile(snapshot);
          }
          for (const afterReconcile of batch.afterReconcile) {
            afterReconcile(this.index.snapshot);
          }
          await environment.publish(batch.reason);
        } catch (error) {
          this.needsBuild = true;
          throw error;
        }
      },
      reportBackgroundError: (error) => environment.reportBackgroundError(error),
    });
  }

  configure(config: CardIndexConfig): void {
    if (this.index.configure(config)) this.needsBuild = true;
  }

  queue(request: IndexRefreshRequest = {}): void {
    this.needsBuild = true;
    this.coordinator.queue(request);
  }

  refresh(request: IndexRefreshRequest = {}): Promise<void> {
    this.needsBuild = true;
    return this.coordinator.refresh(request);
  }

  /** Join outstanding work, or run a Desk mutation against the current snapshot.
   * A queued rebuild includes that mutation in its single view publication. */
  ensureCurrent(afterReconcile?: AfterIndexReconcile): Promise<void> {
    if (!this.needsBuild && !afterReconcile) {
      return this.coordinator.running ?? Promise.resolve();
    }
    return this.coordinator.refresh(afterReconcile ? { afterReconcile } : {});
  }

  suppressQueuedRefresh<T>(operation: () => Promise<T>): Promise<T> {
    return this.coordinator.suppressQueuedRefresh(operation);
  }

  dispose(): void {
    this.coordinator.dispose();
  }
}
