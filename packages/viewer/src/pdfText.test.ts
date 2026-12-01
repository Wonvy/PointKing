import { describe, expect, it } from "vitest";
import { extractTextFromItems, normalizeSelectedText } from "./pdfText";

const IDENTITY_VIEWPORT = [1, 0, 0, -1, 0, 1000];

describe("extractTextFromItems", () => {
  it("extracts CJK text inside a rectangle without spurious spaces", () => {
    const items = [
      { str: "侨安", transform: [20, 0, 0, 20, 100, 900], width: 40, height: 20 },
      { str: "宣传册", transform: [20, 0, 0, 20, 142, 900], width: 60, height: 20 },
      { str: "页脚", transform: [20, 0, 0, 20, 100, 100], width: 40, height: 20 },
    ];
    // Viewport height = 1000, y=900 in PDF space -> ty = 100 in viewport space (top ~83, bottom ~104)
    const text = extractTextFromItems(items, IDENTITY_VIEWPORT, 1000, 1000, {
      x: 9,
      y: 7,
      width: 15,
      height: 5,
    });
    expect(text).toBe("侨安宣传册");
  });

  it("preserves word spacing for Latin text and slices partial horizontal runs", () => {
    const items = [
      { str: "Hello World Preview", transform: [20, 0, 0, 20, 100, 800], width: 190, height: 20 },
    ];
    // Box covers x = 160..295 (roughly "World Preview")
    const text = extractTextFromItems(items, IDENTITY_VIEWPORT, 1000, 1000, {
      x: 16,
      y: 17,
      width: 14,
      height: 5,
    });
    expect(text).toBe("World Preview");
  });

  it("sorts multi-line text top-to-bottom and ignores barely grazed adjacent lines", () => {
    const items = [
      { str: "第二行", transform: [20, 0, 0, 20, 100, 750], width: 60, height: 20 }, // ty = 250
      { str: "第一行", transform: [20, 0, 0, 20, 100, 800], width: 60, height: 20 }, // ty = 200
      { str: "干扰行", transform: [20, 0, 0, 20, 100, 725], width: 60, height: 20 }, // ty = 275 (top ~258)
    ];
    const text = extractTextFromItems(items, IDENTITY_VIEWPORT, 1000, 1000, {
      x: 8,
      y: 18,
      width: 12,
      height: 8, // ry2 = 260, overlap with 干扰行 (~2px) < 35% of line height
    });
    expect(text).toBe("第一行 第二行");
  });

  it("returns empty string for outlined/non-text PDFs", () => {
    const text = extractTextFromItems([], IDENTITY_VIEWPORT, 1000, 1000, {
      x: 10,
      y: 10,
      width: 30,
      height: 20,
    });
    expect(text).toBe("");
  });
});

describe("normalizeSelectedText", () => {
  it("joins CJK lines cleanly while keeping space between English words", () => {
    expect(normalizeSelectedText("第一行\n第二行")).toBe("第一行 第二行");
    expect(normalizeSelectedText("hello   world\nnext   line")).toBe("hello world next line");
  });
});
