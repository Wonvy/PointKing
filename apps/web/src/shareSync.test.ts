import { beforeEach, describe, expect, it, vi } from "vitest";
import { type Annotation, type SharedState, applyChanges, createAnnotation } from "@shibamark/annotate";

/** In-memory stand-in for the share server's annotation endpoints. */
const server = vi.hoisted(() => ({ state: null as unknown as { revision: number } & Record<string, unknown> }));

vi.mock("./api", () => {
  class ApiError extends Error {
    constructor(
      readonly status: number,
      readonly code: string,
    ) {
      super(code);
    }
  }
  const snapshot = () => structuredClone(server.state);
  return {
    ApiError,
    fetchAnnotations: async (_target: unknown, revision: number) => (revision === server.state.revision ? null : snapshot()),
    postAnnotations: async (_target: unknown, changes: { upserts: unknown[]; deletes: unknown[] }) => {
      const { changed, ...next } = applyChanges(server.state as unknown as SharedState, changes);
      server.state = { ...next, revision: server.state.revision + (changed ? 1 : 0) };
      return snapshot();
    },
  };
});

const { ShareSync } = await import("./shareSync");

const note = (id: string, text = id): Annotation =>
  createAnnotation({ id, pageId: "1", shape: { type: "point", x: 1, y: 1 }, text, now: 1 });

function side(initial: Annotation[]) {
  let local = initial;
  const sync = new ShareSync(
    { server: "http://test/", id: "share" },
    { getLocal: () => local, setLocal: (next) => (local = next), onStatus: () => {} },
  );
  return {
    sync,
    get ids() {
      return local.map((annotation) => annotation.id).sort();
    },
    set(next: Annotation[]) {
      local = next;
    },
  };
}

describe("ShareSync between designer and client", () => {
  beforeEach(() => {
    server.state = { revision: 1, annotations: [note("d1")], tombstones: [] };
  });

  it("delivers a new annotation from the other side instead of deleting it", async () => {
    const designer = side([note("d1")]);
    const client = side([]);
    await designer.sync.flush();
    await client.sync.flush();
    expect(client.ids).toEqual(["d1"]);

    client.set([...[note("d1")], note("c1", "client note")]);
    await client.sync.flush();
    await designer.sync.flush();
    await client.sync.flush();

    expect(designer.ids).toEqual(["c1", "d1"]);
    expect(client.ids).toEqual(["c1", "d1"]);
    expect((server.state as unknown as SharedState).tombstones).toEqual([]);
  });

  it("still pushes a real local delete", async () => {
    const designer = side([note("d1")]);
    const client = side([]);
    await designer.sync.flush();
    await client.sync.flush();

    designer.set([]);
    await designer.sync.flush();
    await client.sync.flush();

    expect(client.ids).toEqual([]);
    expect((server.state as unknown as SharedState).annotations).toEqual([]);
  });

  it("does nothing once stopped, even if a request was in flight", async () => {
    const client = side([note("x")]);
    const pending = client.sync.flush();
    client.sync.stop();
    await pending;
    expect((server.state as unknown as SharedState).annotations.map((a) => a.id)).toEqual(["d1"]);
  });
});
