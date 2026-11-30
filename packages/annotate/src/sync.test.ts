import { describe, expect, it } from "vitest";
import { type Annotation, createAnnotation } from "./model";
import { type SharedState, applyChanges, mergeRemote, pendingChanges } from "./sync";

const note = (id: string, updatedAt: number, text = id): Annotation => ({
  ...createAnnotation({ id, pageId: "1", shape: { type: "point", x: 1, y: 1 }, text, now: 1 }),
  updatedAt,
});

describe("applyChanges (server)", () => {
  it("keeps both people's annotations instead of overwriting the list", () => {
    let state: SharedState = { annotations: [], tombstones: [] };
    state = applyChanges(state, { upserts: [note("designer", 10)], deletes: [] });
    state = applyChanges(state, { upserts: [note("client", 11)], deletes: [] });
    expect(state.annotations.map((a) => a.id).sort()).toEqual(["client", "designer"]);
  });

  it("lets the newer edit of the same annotation win", () => {
    let state = applyChanges({ annotations: [], tombstones: [] }, { upserts: [note("a", 20, "new")], deletes: [] });
    state = applyChanges(state, { upserts: [note("a", 10, "stale")], deletes: [] });
    expect(state.annotations[0]?.text).toBe("new");
    expect(state.changed).toBe(false);
  });

  it("does not resurrect a deleted annotation with an older copy", () => {
    let state = applyChanges({ annotations: [], tombstones: [] }, { upserts: [note("a", 10)], deletes: [] });
    state = applyChanges(state, { upserts: [], deletes: ["a"] }, 50);
    state = applyChanges(state, { upserts: [note("a", 10)], deletes: [] });
    expect(state.annotations).toEqual([]);
    expect(state.tombstones).toEqual([{ id: "a", deletedAt: 50 }]);
    state = applyChanges(state, { upserts: [note("a", 60, "edited after delete")], deletes: [] });
    expect(state.annotations.map((a) => a.text)).toEqual(["edited after delete"]);
  });

  it("ignores malformed input", () => {
    const state = applyChanges({ annotations: [], tombstones: [] }, { upserts: [{ id: 3 }, null], deletes: [5, ""] });
    expect(state).toMatchObject({ annotations: [], tombstones: [], changed: false });
  });
});

describe("mergeRemote / pendingChanges (client)", () => {
  it("adds annotations created by the other side", () => {
    const merged = mergeRemote([note("mine", 5)], { annotations: [note("theirs", 6)], tombstones: [] }, new Set());
    expect(merged.map((a) => a.id)).toEqual(["mine", "theirs"]);
  });

  it("keeps a local edit that is newer than the server copy and pushes it", () => {
    const local = [note("a", 30, "local")];
    const remote = { annotations: [note("a", 20, "server")], tombstones: [] };
    expect(mergeRemote(local, remote, new Set(["a"]))[0]?.text).toBe("local");
    expect(pendingChanges(local, remote, new Set(["a"])).upserts.map((a) => a.text)).toEqual(["local"]);
  });

  it("does not bring back something deleted locally, and pushes the delete", () => {
    const remote = { annotations: [note("gone", 5)], tombstones: [] };
    expect(mergeRemote([], remote, new Set(["gone"]))).toEqual([]);
    expect(pendingChanges([], remote, new Set(["gone"])).deletes).toEqual(["gone"]);
  });

  it("removes annotations the other side deleted", () => {
    const merged = mergeRemote([note("a", 5)], { annotations: [], tombstones: [{ id: "a", deletedAt: 9 }] }, new Set(["a"]));
    expect(merged).toEqual([]);
  });
});
