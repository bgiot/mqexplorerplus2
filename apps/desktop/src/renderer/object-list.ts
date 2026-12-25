/**
 * State of one explorer tab (EXP-001, EXP-003): names first, then details in batches, so a long list shows at
 * once and fills in progressively (NFR-002). Plain TypeScript; React reads it with useSyncExternalStore.
 */
import type { MqError, ObjectKind, ObjectRows, Result } from '../shared/types.ts';

/** Small enough that closing a document or switching tabs is never held up for long (NFR-010). */
export const BATCH_SIZE = 50;
const SETTLE_MS = 2000;

export interface ObjectListSource {
  listObjects(connectionId: string, kind: ObjectKind): Promise<Result<string[]>>;
  describeObjects<K extends ObjectKind>(connectionId: string, kind: K, names: string[]): Promise<Result<ObjectRows[K][]>>;
}

export interface ObjectListState<R> {
  rows: readonly R[];
  /** Details read so far while loading; undefined when idle. */
  progress: { done: number; total: number } | undefined;
  loadingNames: boolean;
  /** The last read was started by a timer (EXP-010, `settles`), not by the user. */
  automatic: boolean;
  /** The user stopped the last read; what was not read yet stays as it was. */
  cancelled: boolean;
  error: MqError | undefined;
  updatedAt: Date | undefined;
}

export class ObjectList<K extends ObjectKind> {
  private state: ObjectListState<ObjectRows[K]> = {
    rows: [],
    progress: undefined,
    loadingNames: false,
    automatic: false,
    cancelled: false,
    error: undefined,
    updatedAt: undefined,
  };
  private readonly listeners = new Set<() => void>();
  /** A newer load, or stop(), makes the running one end at its next batch. */
  private run = 0;
  private settling: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly source: ObjectListSource,
    private readonly connectionId: string,
    private readonly kind: K,
  ) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getState = (): ObjectListState<ObjectRows[K]> => this.state;

  private set(patch: Partial<ObjectListState<ObjectRows[K]>>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  get busy(): boolean {
    return this.state.loadingNames || this.state.progress !== undefined;
  }

  /** Reads the names again, then all details. Known rows keep their values until the new ones arrive. */
  async reload(): Promise<void> {
    const run = ++this.run;
    this.set({ loadingNames: true, automatic: false, cancelled: false, progress: undefined, error: undefined });
    const result = await this.source.listObjects(this.connectionId, this.kind);
    if (run !== this.run) return;
    if (!result.ok) {
      this.set({ loadingNames: false, error: result.error });
      return;
    }
    const known = new Map(this.state.rows.map((r) => [r.name, r]));
    this.set({ loadingNames: false, rows: result.value.map((name) => known.get(name) ?? ({ name } as ObjectRows[K])) });
    await this.describe(result.value, run);
  }

  /** Reads the details of these rows only (F5: the ones shown). */
  async refresh(names: readonly string[], automatic = false): Promise<void> {
    const run = ++this.run;
    this.set({ loadingNames: false, automatic, cancelled: false, progress: undefined, error: undefined });
    await this.describe(names, run);
  }

  /**
   * Reads the rows an action changed. With `settles` they are read once more after a moment: a channel or
   * listener takes some time to reach its new status.
   */
  afterAction(names: readonly string[], settles = false): void {
    if (names.length === 0) return;
    // Never leave a running read of the whole list unfinished.
    void (this.busy ? this.reload() : this.refresh(names));
    clearTimeout(this.settling);
    if (settles) this.settling = setTimeout(() => void (this.busy || this.refresh(names, true)), SETTLE_MS);
  }

  /** The user stops the running read (UI-030). */
  cancel(): void {
    if (this.busy) this.set({ cancelled: true });
    this.stop();
  }

  stop(): void {
    clearTimeout(this.settling);
    this.run++;
    if (this.busy) this.set({ loadingNames: false, progress: undefined });
  }

  private async describe(names: readonly string[], run: number): Promise<void> {
    for (let done = 0; done < names.length; done += BATCH_SIZE) {
      this.set({ progress: { done, total: names.length } });
      const result = await this.source.describeObjects(this.connectionId, this.kind, names.slice(done, done + BATCH_SIZE));
      if (run !== this.run) return;
      if (!result.ok) {
        this.set({ progress: undefined, error: result.error });
        return;
      }
      const fresh = new Map(result.value.map((r) => [r.name, r]));
      this.set({
        rows: this.state.rows.map((old) => {
          const row = fresh.get(old.name);
          if (!row) return old;
          // An object deleted meanwhile keeps its last values, marked as deleted (spec 08 §3.2 step 4).
          return row.deleted ? { ...old, deleted: true } : row;
        }),
      });
    }
    this.set({ progress: undefined, updatedAt: new Date() });
  }
}
