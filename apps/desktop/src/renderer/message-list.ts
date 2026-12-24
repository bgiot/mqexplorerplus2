/** State of a message list document (spec 05 §3). Pulls chunks from the MQ worker, so it can stop at any time. */
import { compileTextCriterion, matchesMqmd, type CopyKey, type MessageCriteria, type MessagePosition, type MessageSummary, type QueueRow } from '@mqx/mq-core';
import type { MqxApi } from '../shared/api.ts';
import type { MqError } from '../shared/types.ts';

const CHUNK_SIZE = 100;

export type MessageSource = Pick<MqxApi, 'startBrowse' | 'browseNext' | 'stopBrowse' | 'describeObjects' | 'matchBodies'>;

export interface MessageListState {
  rows: readonly MessageSummary[];
  /** Messages read so far by the running browse; undefined when idle. */
  browsing: number | undefined;
  /** About how many it will read, when that is known. */
  browseTotal?: number | undefined;
  /** Progress of a search in the loaded messages; undefined when idle. */
  filtering: { done: number; total: number } | undefined;
  /** Set while the rows are the result of such a search: how many messages are loaded (MSG-023). */
  loaded: number | undefined;
  /** Why the last browse ended. */
  ended: 'end' | 'limit' | 'cancelled' | undefined;
  queue: QueueRow | undefined;
  error: MqError | undefined;
  updatedAt: Date | undefined;
}

export class MessageList {
  private state: MessageListState = {
    rows: [],
    browsing: undefined,
    filtering: undefined,
    loaded: undefined,
    ended: undefined,
    queue: undefined,
    error: undefined,
    updatedAt: undefined,
  };
  private readonly listeners = new Set<() => void>();
  /** A newer browse, or cancel(), makes the running one end at its next chunk. */
  private run = 0;
  /** Last message read, matching or not: "continue" goes on from there. */
  private last: MessagePosition | undefined;

  /** All messages loaded, while the rows are a part of them. */
  private all: readonly MessageSummary[] | undefined;
  private lastSearch: { criteria: MessageCriteria; limit: number } | undefined;

  constructor(
    private readonly source: MessageSource,
    private readonly connectionId: string,
    private readonly queue: string,
  ) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getState = (): MessageListState => this.state;

  private set(patch: Partial<MessageListState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  /** MSG-021: empties the list and reads from the first message. */
  async search(criteria: MessageCriteria, limit: number): Promise<void> {
    this.last = undefined;
    this.all = undefined;
    this.lastSearch = { criteria, limit };
    this.set({ rows: [], loaded: undefined });
    await this.browse(criteria, limit);
  }

  /** MSG-022: reads on after the last message, adding to the list. */
  async continue(criteria: MessageCriteria, limit: number): Promise<void> {
    const rows = this.all ?? this.state.rows;
    this.all = undefined;
    this.set({ rows, loaded: undefined });
    await this.browse(criteria, limit);
  }

  /** Reads the queue again after messages were put or removed, with the criteria last used. */
  async refresh(): Promise<void> {
    if (this.lastSearch) await this.search(this.lastSearch.criteria, this.lastSearch.limit);
  }

  /**
   * MSG-023: applies the criteria to the messages already loaded. Only their summaries are here (ARC-033), so for a
   * criterion about their bodies the worker reads just these messages again. One that is gone is judged by its
   * preview for a text, and does not match bytes.
   */
  async searchLoaded(criteria: MessageCriteria): Promise<void> {
    const run = ++this.run;
    const all = this.all ?? this.state.rows;
    let rows = all.filter((m) => matchesMqmd(m, criteria));
    const { text, hex } = criteria;
    const criterion = hex?.in === 'data' ? { hex: hex.digits } : text ? { text } : undefined;
    if (criterion) {
      const expression = compileTextCriterion(text);
      const candidates = rows;
      const matching: MessageSummary[] = [];
      let done = 0;
      while (done < candidates.length) {
        this.set({ filtering: { done, total: candidates.length }, error: undefined });
        const chunk = candidates.slice(done, done + CHUNK_SIZE);
        const keys = chunk.map(({ msgId, correlId }) => ({ msgId, correlId }));
        const result = await this.source.matchBodies(this.connectionId, this.queue, keys, criterion);
        if (run !== this.run) return;
        if (!result.ok) {
          this.set({ filtering: undefined, error: result.error });
          return;
        }
        for (const [i, matches] of result.value.entries()) {
          const message = chunk[i];
          if (message && (matches ?? (text !== undefined && (message.preview === undefined || expression?.test(message.preview))))) matching.push(message);
        }
        done += result.value.length;
      }
      rows = matching;
    }
    this.all = all;
    this.set({ rows, loaded: all.length, filtering: undefined, error: undefined });
  }

  /** Ends a search in the loaded messages: shows them all again. */
  showLoaded(): void {
    if (!this.all) return;
    const rows = this.all;
    this.all = undefined;
    this.set({ rows, loaded: undefined });
  }

  cancel(): void {
    this.run++;
    if (this.state.filtering) this.set({ filtering: undefined });
    if (this.state.browsing !== undefined) this.set({ browsing: undefined, ended: 'cancelled', updatedAt: new Date() });
  }

  private async browse(criteria: MessageCriteria, limit: number): Promise<void> {
    const run = ++this.run;
    const superseded = () => run !== this.run;
    this.set({ browsing: 0, browseTotal: undefined, ended: undefined, error: undefined });

    // MSG-026: depth and get/put status first. A failure here is not worth stopping for.
    const details = await this.source.describeObjects(this.connectionId, 'queues', [this.queue]);
    if (superseded()) return;
    if (details.ok) {
      const queue = details.value[0];
      // Going on after a message, it is not known how many are left.
      this.set({ queue, browseTotal: queue?.depth === undefined || this.last ? undefined : Math.min(queue.depth, limit) });
    }

    const started = await this.source.startBrowse(this.connectionId, { queue: this.queue, criteria, ...(this.last ? { after: this.last } : {}) });
    if (!started.ok) {
      if (!superseded()) this.set({ browsing: undefined, error: started.error });
      return;
    }
    const stop = () => void this.source.stopBrowse(this.connectionId, started.value);

    let browsed = 0;
    while (!superseded() && browsed < limit) {
      const result = await this.source.browseNext(this.connectionId, started.value, Math.min(CHUNK_SIZE, limit - browsed));
      if (superseded()) break;
      if (!result.ok) {
        this.set({ browsing: undefined, error: result.error }); // the worker has ended the browse
        return;
      }
      const chunk = result.value;
      browsed += chunk.browsed;
      this.last = chunk.last;
      const rows = chunk.restarted ? [] : this.state.rows;
      this.set({ rows: [...rows, ...chunk.messages], browsing: browsed });
      if (chunk.end) {
        this.set({ browsing: undefined, ended: 'end', updatedAt: new Date() });
        return;
      }
    }
    stop();
    if (!superseded()) this.set({ browsing: undefined, ended: 'limit', updatedAt: new Date() });
  }
}

/**
 * The chosen messages in queue order, to copy (MSG-041). Messages can have the same IDs: `nth` counts those before it
 * in the list. Browsing by ID would otherwise find the first one each time.
 */
export function copyKeys(chosen: readonly MessageSummary[], all: readonly MessageSummary[]): CopyKey[] {
  const wanted = new Set(chosen.map((m) => m.index));
  const seen = new Map<string, number>();
  const keys: CopyKey[] = [];
  for (const { index, msgId, correlId } of [...all].sort((a, b) => a.index - b.index)) {
    const id = msgId + correlId;
    const nth = seen.get(id) ?? 0;
    seen.set(id, nth + 1);
    if (wanted.has(index)) keys.push({ msgId, correlId, nth });
  }
  return keys;
}
