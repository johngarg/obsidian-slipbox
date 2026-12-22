import type { VaultCardIndex } from "./card-index.js";

export type IndexRefreshReason = "index" | "ordering";

export type AfterIndexReconcile = (snapshot: VaultCardIndex) => void;

export interface IndexRefreshRequest {
  readonly reason?: IndexRefreshReason;
  readonly afterReconcile?: AfterIndexReconcile;
}

export interface IndexRefreshBatch {
  readonly reason: IndexRefreshReason;
  readonly afterReconcile: readonly AfterIndexReconcile[];
}

export interface IndexRefreshCoordinatorEnvironment {
  readonly delayMs: number;
  schedule(callback: () => void, delayMs: number): unknown;
  cancelScheduled(handle: unknown): void;
  run(batch: IndexRefreshBatch): Promise<void>;
  reportBackgroundError(error: unknown): void;
}

/** Debounce refresh events and serialize every full index rebuild. */
export class IndexRefreshCoordinator {
  private scheduledHandle: unknown = null;
  private queueSuppressionDepth = 0;
  private immediateRequested = false;
  private pendingReason: IndexRefreshReason | null = null;
  private pendingAfterReconcile: AfterIndexReconcile[] = [];
  private inFlight: Promise<void> | null = null;
  private disposed = false;

  constructor(
    private readonly environment: IndexRefreshCoordinatorEnvironment,
  ) {}

  get running(): Promise<void> | null {
    return this.inFlight;
  }

  queue(request: IndexRefreshRequest = {}): void {
    if (this.disposed) {
      return;
    }
    this.enqueue(request);
    this.cancelTimer();
    if (this.inFlight === null) {
      this.schedulePending();
    }
  }

  /** Keep merging events during writes, but let an explicit refresh consume them. */
  async suppressQueuedRefresh<T>(operation: () => Promise<T>): Promise<T> {
    this.queueSuppressionDepth += 1;
    this.cancelTimer();
    try {
      return await operation();
    } finally {
      this.queueSuppressionDepth -= 1;
      this.schedulePending();
    }
  }

  private schedulePending(): void {
    if (
      this.pendingReason === null || this.queueSuppressionDepth > 0 ||
      this.immediateRequested || this.scheduledHandle !== null
    ) {
      return;
    }
    this.scheduledHandle = this.environment.schedule(() => {
      this.scheduledHandle = null;
      void this.startDrain().catch((error: unknown) => {
        this.environment.reportBackgroundError(error);
      });
    }, this.environment.delayMs);
  }

  refresh(request: IndexRefreshRequest = {}): Promise<void> {
    if (this.disposed) {
      return Promise.resolve();
    }
    this.cancelTimer();
    this.enqueue(request);
    this.immediateRequested = true;
    return this.startDrain();
  }

  dispose(): void {
    this.disposed = true;
    this.cancelTimer();
    this.pendingReason = null;
    this.pendingAfterReconcile = [];
  }

  private enqueue(request: IndexRefreshRequest): void {
    const reason = request.reason ?? "index";
    this.pendingReason =
      this.pendingReason === "ordering" || reason === "ordering"
        ? "ordering"
        : "index";
    if (request.afterReconcile !== undefined) {
      this.pendingAfterReconcile.push(request.afterReconcile);
    }
  }

  private cancelTimer(): void {
    if (this.scheduledHandle === null) {
      return;
    }
    this.environment.cancelScheduled(this.scheduledHandle);
    this.scheduledHandle = null;
  }

  private startDrain(): Promise<void> {
    if (this.inFlight !== null) {
      return this.inFlight;
    }
    // Install the shared promise before running any synchronous callbacks.
    let resolveDrain!: (work: Promise<void>) => void;
    const inFlight = new Promise<void>((resolve) => { resolveDrain = resolve; });
    this.inFlight = inFlight;
    resolveDrain(this.drain());
    return inFlight;
  }

  private async drain(): Promise<void> {
    try {
      while (!this.disposed && this.pendingReason !== null) {
        const deferred = this.queueSuppressionDepth > 0 || this.scheduledHandle !== null;
        if (deferred && !this.immediateRequested) {
          return;
        }
        this.immediateRequested = false;
        const batch: IndexRefreshBatch = {
          reason: this.pendingReason,
          afterReconcile: this.pendingAfterReconcile,
        };
        this.pendingReason = null;
        this.pendingAfterReconcile = [];
        await this.environment.run(batch);
      }
    } finally {
      // Clear synchronously so a refresh in the next microtask starts a drain.
      this.inFlight = null;
      this.immediateRequested = false;
      this.schedulePending();
    }
  }
}
