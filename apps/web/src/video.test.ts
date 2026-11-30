import { describe, expect, it } from "vitest";
import { type Annotation, createAnnotation } from "@pointking/annotate";
import { activeVideoAnnotationId, adjacentAnnotation, isWholeFrame, timedAnnotations } from "./video";

const at = (id: string, videoTime: number | undefined, createdAt = 1): Annotation =>
  createAnnotation({
    id,
    pageId: "1",
    shape: { type: "point", x: 10, y: 10 },
    text: id,
    now: createdAt,
    ...(videoTime === undefined ? {} : { videoTime }),
  });

describe("video helpers", () => {
  const annotations = [at("c", 5), at("a", 2), at("still", undefined), at("b", 4), at("b2", 4, 2)];

  it("orders timed annotations by time, then creation", () => {
    expect(timedAnnotations(annotations).map((item) => item.id)).toEqual(["a", "b", "b2", "c"]);
  });

  it("finds the previous and next annotation, skipping the one under the playhead", () => {
    expect(adjacentAnnotation(annotations, 0, "next")?.id).toBe("a");
    expect(adjacentAnnotation(annotations, 2.05, "next")?.id).toBe("b");
    expect(adjacentAnnotation(annotations, 4, "previous")?.id).toBe("a");
    expect(adjacentAnnotation(annotations, 5, "next")).toBeNull();
    expect(adjacentAnnotation(annotations, 1, "previous")).toBeNull();
  });

  it("highlights the closest annotation within the playback window", () => {
    expect(activeVideoAnnotationId({ annotations, playback: playbackAt(4.3) })).toBe("b");
    expect(activeVideoAnnotationId({ annotations, playback: playbackAt(3.2) })).toBeNull();
    expect(activeVideoAnnotationId({ annotations, playback: null })).toBeNull();
  });

  it("recognises whole-frame comments", () => {
    const frame = createAnnotation({ pageId: "1", shape: { type: "rect", x: 0, y: 0, width: 100, height: 100 }, text: "x" });
    const box = createAnnotation({ pageId: "1", shape: { type: "rect", x: 0, y: 0, width: 50, height: 100 }, text: "x" });
    expect(isWholeFrame(frame)).toBe(true);
    expect(isWholeFrame(box)).toBe(false);
  });
});

function playbackAt(time: number) {
  return { time, duration: 10, paused: true, rate: 1, volume: 1, muted: false };
}
