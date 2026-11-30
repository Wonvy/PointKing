import { describe, expect, it } from "vitest";
import {
  type Annotation,
  createAnnotation,
  fromLegacyAnnotation,
  fromLegacyAnnotations,
  isCommittable,
  moveRect,
  numberAnnotations,
  parseAnnotation,
  rectFromPoints,
  resizeRect,
  splitEditText,
  toLegacyAnnotation,
  toPagePoint,
} from "./index";

describe("createAnnotation", () => {
  it("clamps shapes onto the page", () => {
    const annotation = createAnnotation({
      pageId: "1",
      shape: { type: "rect", x: 90, y: -5, width: 30, height: 10 },
      now: 1000,
    });
    expect(annotation.shape).toEqual({ type: "rect", x: 90, y: 0, width: 10, height: 10 });
    expect(annotation.status).toBe("open");
    expect(annotation.createdAt).toBe(1000);
  });
});

describe("isCommittable", () => {
  const base = { text: "", images: [] as string[] };
  it("keeps delete marks without text", () => {
    expect(isCommittable({ ...base, kind: "delete" })).toBe(true);
  });
  it("drops empty suggestions", () => {
    expect(isCommittable({ ...base, kind: "suggest" })).toBe(false);
    expect(isCommittable({ ...base, kind: "suggest", text: "   " })).toBe(false);
  });
  it("keeps edits with either side filled", () => {
    expect(isCommittable({ ...base, kind: "edit", edit: { from: "", to: "¥26" } })).toBe(true);
  });
  it("keeps image-only annotations", () => {
    expect(isCommittable({ ...base, kind: "suggest", images: ["data:image/png;base64,AA"] })).toBe(true);
  });
});

describe("numberAnnotations", () => {
  it("orders by page, then video time, then creation", () => {
    const make = (id: string, pageId: string, createdAt: number, videoTime?: number): Annotation => ({
      ...createAnnotation({ id, pageId, shape: { type: "point", x: 1, y: 1 }, text: id, now: createdAt }),
      ...(videoTime === undefined ? {} : { videoTime }),
    });
    const numbers = numberAnnotations([
      make("late-p1", "1", 300),
      make("p2", "2", 100),
      make("early-p1", "1", 200),
      make("video-5s", "10", 50, 5),
      make("video-2s", "10", 60, 2),
    ]);
    expect([...numbers.entries()]).toEqual([
      ["early-p1", 1],
      ["late-p1", 2],
      ["p2", 3],
      ["video-2s", 4],
      ["video-5s", 5],
    ]);
  });
});

describe("geometry", () => {
  it("builds the same box whichever way you drag", () => {
    expect(rectFromPoints({ x: 30, y: 40 }, { x: 10, y: 20 })).toEqual({ type: "rect", x: 10, y: 20, width: 20, height: 20 });
  });
  it("converts client positions to page percentages", () => {
    expect(toPagePoint(150, 300, { left: 100, top: 100, width: 200, height: 400 })).toEqual({ x: 25, y: 50 });
    expect(toPagePoint(0, 9999, { left: 100, top: 100, width: 200, height: 400 })).toEqual({ x: 0, y: 100 });
  });
  it("keeps moved boxes on the page", () => {
    const rect = { type: "rect" as const, x: 80, y: 80, width: 15, height: 15 };
    expect(moveRect(rect, 50, -200)).toEqual({ ...rect, x: 85, y: 0 });
  });
  it("resizes from either corner with a minimum size", () => {
    const rect = { type: "rect" as const, x: 10, y: 10, width: 20, height: 20 };
    expect(resizeRect(rect, "bottom-right", { x: 50, y: 40 })).toEqual({ type: "rect", x: 10, y: 10, width: 40, height: 30 });
    expect(resizeRect(rect, "top-left", { x: 30, y: 30 })).toEqual({ type: "rect", x: 30, y: 30, width: 1, height: 1 });
  });
});

describe("legacy import", () => {
  it("maps a legacy rectangle with an arrow and reference image", () => {
    const annotation = fromLegacyAnnotation({
      id: "legacy-1",
      type: "mark",
      pageId: 2,
      x: 10,
      y: 20,
      width: 30,
      height: 5,
      text: "Logo 再大一点",
      intent: "suggestion",
      color: "#00c2a8",
      images: ["data:image/png;base64,AA"],
      imageAnchors: [4],
      arrowX: 70,
      arrowY: 60,
      arrowAnchor: "right",
      createdAt: 1700000000000,
      updatedAt: 1700000005000,
    });
    expect(annotation).toMatchObject({
      id: "legacy-1",
      pageId: "2",
      kind: "suggest",
      shape: { type: "rect", x: 10, y: 20, width: 30, height: 5 },
      images: ["data:image/png;base64,AA"],
      imageAnchors: [4],
      arrow: { x: 70, y: 60, anchor: "right", width: 0.75 },
      status: "open",
      createdAt: 1700000000000,
      updatedAt: 1700000005000,
    });
  });

  it("recovers structured edits from legacy free text", () => {
    expect(splitEditText("¥28 → ¥26")).toEqual({ from: "¥28", to: "¥26" });
    expect(splitEditText("10.01 改为 10.08")).toEqual({ from: "10.01", to: "10.08" });
    expect(splitEditText("价格写错了")).toBeNull();
    const annotation = fromLegacyAnnotation({ id: "e", type: "text", pageId: "1", x: 5, y: 5, text: "¥28 -> ¥26", intent: "editText" });
    expect(annotation?.kind).toBe("edit");
    expect(annotation?.edit).toEqual({ from: "¥28", to: "¥26" });
    expect(annotation?.text).toBe("");
  });

  it("keeps unstructured edit text as a note", () => {
    const annotation = fromLegacyAnnotation({ id: "e", type: "text", pageId: "1", x: 5, y: 5, text: "价格写错了", intent: "editText" });
    expect(annotation?.edit).toBeUndefined();
    expect(annotation?.text).toBe("价格写错了");
  });

  it("skips drafts, empty items and unknown types like legacy did", () => {
    expect(
      fromLegacyAnnotations([
        { id: "draft", type: "text", x: 1, y: 1, text: "x", draft: true },
        { id: "empty", type: "mark", x: 1, y: 1, width: 2, height: 2, text: "", intent: "suggestion" },
        { id: "arrow", type: "arrow", x: 1, y: 1 },
        { id: "delete", type: "mark", x: 1, y: 1, width: 2, height: 2, text: "", intent: "deleteContent" },
        null,
      ]).map((item) => item.id),
    ).toEqual(["delete"]);
  });

  it("round-trips to the legacy shape", () => {
    const annotation = createAnnotation({
      id: "rt",
      pageId: "1",
      shape: { type: "rect", x: 1, y: 2, width: 3, height: 4 },
      kind: "edit",
      edit: { from: "A", to: "B" },
      now: 5,
    });
    const legacy = toLegacyAnnotation(annotation);
    expect(legacy).toMatchObject({ type: "mark", intent: "editText", text: "A → B", x: 1, y: 2, width: 3, height: 4 });
    expect(fromLegacyAnnotation(legacy)?.edit).toEqual({ from: "A", to: "B" });
  });
});

describe("parseAnnotation", () => {
  it("accepts its own output", () => {
    const annotation = createAnnotation({ pageId: "3", shape: { type: "point", x: 4, y: 5 }, text: "hi", now: 9 });
    expect(parseAnnotation(JSON.parse(JSON.stringify(annotation)))).toEqual(annotation);
  });
  it("rejects malformed records", () => {
    expect(parseAnnotation({ id: "x", shape: { type: "circle", x: 1, y: 1 } })).toBeNull();
    expect(parseAnnotation({ shape: { type: "point", x: 1, y: 1 } })).toBeNull();
    expect(parseAnnotation("nope")).toBeNull();
  });
});
