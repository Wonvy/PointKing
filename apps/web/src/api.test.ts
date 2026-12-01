import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchFile } from "./api";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("fetchFile streaming progress", () => {
  it("reports incremental bytes and returns the combined ArrayBuffer when Content-Length is present", async () => {
    const chunks = [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5]), new Uint8Array([6, 7, 8, 9])];
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: { "content-length": "9" },
      }),
    );

    const events: [number, number][] = [];
    const result = await fetchFile({ server: "https://example.com/", id: "abcdefghijklmnop" }, "main", (loaded, total) => {
      events.push([loaded, total]);
    });

    expect([...new Uint8Array(result)]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(events[0]).toEqual([0, 9]);
    expect(events[events.length - 1]).toEqual([9, 9]);
  });

  it("handles unknown Content-Length by passing total 0 until completion", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([10, 20, 30]));
        controller.close();
      },
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(stream, { status: 200 }));

    const events: [number, number][] = [];
    const result = await fetchFile({ server: "https://example.com/", id: "abcdefghijklmnop" }, "main", (loaded, total) => {
      events.push([loaded, total]);
    });

    expect([...new Uint8Array(result)]).toEqual([10, 20, 30]);
    expect(events[0]).toEqual([0, 0]);
    expect(events[events.length - 1]).toEqual([3, 3]);
  });
});
