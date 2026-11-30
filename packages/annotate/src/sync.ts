/**
 * Per-annotation merging for shared documents. Each annotation wins or loses
 * on its own `updatedAt`, and deletions leave a tombstone, so two people
 * annotating at once never overwrite each other's work (the legacy share
 * server replaced the whole list on every save).
 */
import { type Annotation, parseAnnotation } from "./model";

export interface Tombstone {
  id: string;
  deletedAt: number;
}

export interface ChangeSet {
  upserts: Annotation[];
  deletes: string[];
}

export interface SharedState {
  annotations: Annotation[];
  tombstones: Tombstone[];
}

const TOMBSTONE_LIMIT = 5000;

/** Server side: apply one client's changes to the stored state. */
export function applyChanges(
  state: SharedState,
  changes: { upserts: unknown[]; deletes: unknown[] },
  now = Date.now(),
): SharedState & { changed: boolean } {
  const byId = new Map(state.annotations.map((annotation) => [annotation.id, annotation]));
  const tombs = new Map(state.tombstones.map((tomb) => [tomb.id, tomb.deletedAt]));
  let changed = false;

  for (const raw of changes.upserts) {
    const incoming = parseAnnotation(raw);
    if (!incoming) continue;
    const deletedAt = tombs.get(incoming.id);
    if (deletedAt !== undefined && deletedAt >= incoming.updatedAt) continue;
    const existing = byId.get(incoming.id);
    if (existing && existing.updatedAt > incoming.updatedAt) continue;
    byId.set(incoming.id, incoming);
    tombs.delete(incoming.id);
    changed = true;
  }

  for (const id of changes.deletes) {
    if (typeof id !== "string" || !id) continue;
    if (byId.delete(id) || !tombs.has(id)) changed = true;
    tombs.set(id, now);
  }

  const tombstones = [...tombs.entries()]
    .map(([id, deletedAt]) => ({ id, deletedAt }))
    .sort((a, b) => b.deletedAt - a.deletedAt)
    .slice(0, TOMBSTONE_LIMIT);
  return { annotations: [...byId.values()], tombstones, changed };
}

/**
 * Client side: fold the server's state into the local list.
 *
 * `knownIds` are the ids this client has already seen on the server. An id
 * the server still has but the client no longer does was deleted locally and
 * is waiting to be pushed, so it must not come back.
 */
export function mergeRemote(
  local: readonly Annotation[],
  remote: SharedState,
  knownIds: ReadonlySet<string>,
): Annotation[] {
  const result = new Map(local.map((annotation) => [annotation.id, annotation]));
  for (const incoming of remote.annotations) {
    const mine = result.get(incoming.id);
    if (!mine) {
      if (!knownIds.has(incoming.id)) result.set(incoming.id, incoming);
    } else if (incoming.updatedAt > mine.updatedAt) {
      result.set(incoming.id, incoming);
    }
  }
  for (const tomb of remote.tombstones) {
    const mine = result.get(tomb.id);
    if (mine && mine.updatedAt <= tomb.deletedAt) result.delete(tomb.id);
  }
  return [...result.values()];
}

/** What this client still has to send after merging the server's state. */
export function pendingChanges(
  local: readonly Annotation[],
  remote: SharedState,
  knownIds: ReadonlySet<string>,
): ChangeSet {
  const server = new Map(remote.annotations.map((annotation) => [annotation.id, annotation.updatedAt]));
  const localIds = new Set(local.map((annotation) => annotation.id));
  return {
    upserts: local.filter((annotation) => {
      const theirs = server.get(annotation.id);
      return theirs === undefined || annotation.updatedAt > theirs;
    }),
    deletes: [...server.keys()].filter((id) => knownIds.has(id) && !localIds.has(id)),
  };
}

export function sameAnnotations(a: readonly Annotation[], b: readonly Annotation[]): boolean {
  if (a.length !== b.length) return false;
  const stamps = new Map(a.map((annotation) => [annotation.id, annotation.updatedAt]));
  return b.every((annotation) => stamps.get(annotation.id) === annotation.updatedAt);
}
