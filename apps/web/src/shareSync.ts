/**
 * Keeps the open document's annotations in step with the share server:
 * pulls every few seconds, pushes shortly after local edits, and merges per
 * annotation so neither side overwrites the other. (P2 replaces polling with
 * a live connection.)
 */
import { type Annotation, mergeRemote, pendingChanges, sameAnnotations } from "@pointking/annotate";
import { ApiError, type ServerState, type ShareTarget, fetchAnnotations, postAnnotations } from "./api";

export type SyncStatus = "syncing" | "ok" | "offline" | "gone";

interface Hooks {
  getLocal(): Annotation[];
  setLocal(annotations: Annotation[]): void;
  onStatus(status: SyncStatus): void;
}

const POLL_MS = 4000;
const PUSH_DELAY_MS = 500;

export class ShareSync {
  private state: ServerState = { revision: 0, annotations: [], tombstones: [] };
  private known = new Set<string>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private pushTimer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  private again = false;
  private stopped = false;

  constructor(
    readonly target: ShareTarget,
    private readonly hooks: Hooks,
    initial?: ServerState,
  ) {
    if (initial) this.accept(initial);
  }

  start(): void {
    void this.tick();
    this.timer = setInterval(() => void this.tick(), POLL_MS);
  }

  stop(): void {
    this.stopped = true;
    clearInterval(this.timer);
    clearTimeout(this.pushTimer);
  }

  /** Call after a local change; batches quick successive edits. */
  nudge(): void {
    if (this.stopped) return;
    clearTimeout(this.pushTimer);
    this.pushTimer = setTimeout(() => void this.tick(), PUSH_DELAY_MS);
  }

  /** Push whatever is pending right now (e.g. before leaving the page). */
  flush(): Promise<void> {
    return this.tick();
  }

  private accept(state: ServerState): void {
    this.state = state;
  }

  /**
   * Folds the server copy into the local list. An id only becomes "known"
   * once it has been in the local list: a remote id that is known but
   * missing locally means this side deleted it; one that is not yet known
   * is the other side's new annotation.
   */
  private merge(): Annotation[] {
    const local = this.hooks.getLocal();
    const merged = mergeRemote(local, this.state, this.known);
    if (!sameAnnotations(merged, local)) this.hooks.setLocal(merged);
    for (const annotation of merged) this.known.add(annotation.id);
    return merged;
  }

  private async tick(): Promise<void> {
    if (this.stopped) return;
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    try {
      const pulled = await fetchAnnotations(this.target, this.state.revision);
      if (this.stopped) return;
      if (pulled) this.accept(pulled);
      const merged = this.merge();
      const changes = pendingChanges(merged, this.state, this.known);
      if (changes.upserts.length || changes.deletes.length) {
        this.hooks.onStatus("syncing");
        const pushed = await postAnnotations(this.target, changes);
        if (this.stopped) return;
        this.accept(pushed);
        this.merge();
      }
      this.hooks.onStatus("ok");
    } catch (error) {
      if (this.stopped) return;
      const gone = error instanceof ApiError && (error.status === 404 || error.status === 410 || error.status === 401 || error.status === 403);
      this.hooks.onStatus(gone ? "gone" : "offline");
      if (gone) this.stop();
    } finally {
      this.running = false;
      if (this.again && !this.stopped) {
        this.again = false;
        void this.tick();
      }
    }
  }
}
