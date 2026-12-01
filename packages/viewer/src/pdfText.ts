import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFPageProxy } from "pdfjs-dist";

type TextContent = Awaited<ReturnType<PDFPageProxy["getTextContent"]>>;

export interface PdfTextRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TextItemLike {
  str: string;
  transform: number[];
  width: number;
  height?: number;
}

const MAX_EXTRACTED_CHARS = 500;
const textContentCache = new WeakMap<PDFPageProxy, Promise<TextContent>>();

export function getCachedTextContent(page: PDFPageProxy): Promise<TextContent> {
  let pending = textContentCache.get(page);
  if (!pending) {
    pending = page.getTextContent().catch((error) => {
      textContentCache.delete(page);
      throw error;
    });
    textContentCache.set(page, pending);
  }
  return pending;
}

function isCjkChar(char: string | undefined): boolean {
  if (!char) return false;
  return /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(char);
}

function joinSmart(left: string, right: string, gapPx: number, fontSize: number): string {
  if (!left) return right;
  if (!right) return left;
  const last = Array.from(left).at(-1);
  const first = Array.from(right)[0];
  if (/\s/.test(last ?? "") || /\s/.test(first ?? "")) return `${left}${right}`;
  if (isCjkChar(last) || isCjkChar(first)) {
    return gapPx > fontSize * 0.8 ? `${left} ${right}` : `${left}${right}`;
  }
  return gapPx > fontSize * 0.2 ? `${left} ${right}` : `${left}${right}`;
}

export function normalizeSelectedText(raw: string): string {
  const lines = raw
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean);
  let out = "";
  for (const line of lines) {
    out = out ? joinSmart(out, line, 10, 10) : line;
  }
  return out.trim().slice(0, MAX_EXTRACTED_CHARS);
}

interface Fragment {
  text: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
  fontSize: number;
}

export function extractTextFromItems(
  items: readonly (TextItemLike | Record<string, unknown>)[],
  viewportTransform: readonly number[],
  viewportWidth: number,
  viewportHeight: number,
  rect: PdfTextRect,
): string {
  if (viewportWidth <= 0 || viewportHeight <= 0 || rect.width <= 0 || rect.height <= 0) return "";
  const rx1 = (rect.x / 100) * viewportWidth;
  const ry1 = (rect.y / 100) * viewportHeight;
  const rx2 = ((rect.x + rect.width) / 100) * viewportWidth;
  const ry2 = ((rect.y + rect.height) / 100) * viewportHeight;
  const rHeight = ry2 - ry1;

  const fragments: Fragment[] = [];

  for (const raw of items) {
    if (!("str" in raw) || typeof raw.str !== "string" || !raw.str) continue;
    if (!("transform" in raw) || !Array.isArray(raw.transform) || raw.transform.length < 6) continue;
    const item = raw as TextItemLike;
    const [a = 1, b = 0, c = 0, d = 1, tx = 0, ty = 0] = pdfjs.Util.transform(
      viewportTransform as number[],
      item.transform,
    );
    const fontHeight = Math.hypot(c, d) || Math.hypot(a, b) || item.height || 10;
    const chars = Array.from(item.str);
    const width = item.width > 0 ? item.width : fontHeight * chars.length * 0.5;

    let left: number;
    let right: number;
    let top: number;
    let bottom: number;
    const horizontal = Math.abs(a) >= Math.abs(b);

    if (horizontal) {
      left = a >= 0 ? tx : tx - width;
      right = left + width;
      top = ty - fontHeight * 0.85;
      bottom = ty + fontHeight * 0.2;
    } else {
      const hLen = Math.hypot(a, b) || 1;
      const ux = a / hLen;
      const uy = b / hLen;
      const vLen = Math.hypot(c, d) || 1;
      const vx = c / vLen;
      const vy = d / vLen;
      const xs = [tx, tx + ux * width, tx + vx * fontHeight, tx + ux * width + vx * fontHeight];
      const ys = [ty, ty + uy * width, ty + vy * fontHeight, ty + uy * width + vy * fontHeight];
      left = Math.min(...xs);
      right = Math.max(...xs);
      top = Math.min(...ys);
      bottom = Math.max(...ys);
    }

    const overlapY = Math.min(bottom, ry2) - Math.max(top, ry1);
    const overlapX = Math.min(right, rx2) - Math.max(left, rx1);
    const itemHeight = Math.max(1, bottom - top);
    if (overlapX <= 0 || overlapY < 0.35 * Math.min(itemHeight, rHeight)) continue;

    let text = item.str;
    let fragLeft = Math.max(left, rx1);
    let fragRight = Math.min(right, rx2);

    if (horizontal && width > 0 && chars.length > 1 && (rx1 > left || rx2 < right)) {
      const startFrac = Math.max(0, (rx1 - left) / width);
      const endFrac = Math.min(1, (rx2 - left) / width);
      const startIdx = Math.max(0, Math.floor(startFrac * chars.length + 0.25));
      const endIdx = Math.min(chars.length, Math.ceil(endFrac * chars.length - 0.25));
      if (endIdx <= startIdx) continue;
      text = chars.slice(startIdx, endIdx).join("");
      fragLeft = left + (startIdx / chars.length) * width;
      fragRight = left + (endIdx / chars.length) * width;
    }

    if (!text.trim()) continue;
    fragments.push({
      text,
      left: fragLeft,
      right: fragRight,
      top,
      bottom,
      fontSize: fontHeight,
    });
  }

  if (fragments.length === 0) return "";

  fragments.sort((x, y) => x.top - y.top || x.left - y.left);

  const lines: Fragment[][] = [];
  for (const frag of fragments) {
    const line = lines.find((group) => {
      const first = group[0]!;
      const yTolerance = Math.max(first.bottom - first.top, frag.bottom - frag.top) * 0.5;
      const midA = (first.top + first.bottom) / 2;
      const midB = (frag.top + frag.bottom) / 2;
      return Math.abs(midA - midB) <= yTolerance;
    });
    if (line) line.push(frag);
    else lines.push([frag]);
  }

  lines.sort((a, b) => a[0]!.top - b[0]!.top);

  const lineStrings: string[] = [];
  for (const line of lines) {
    line.sort((a, b) => a.left - b.left);
    let text = "";
    let prevRight = 0;
    let prevFont = 10;
    for (const frag of line) {
      if (!text) {
        text = frag.text.trimStart();
      } else {
        const gap = Math.max(0, frag.left - prevRight);
        text = joinSmart(text, frag.text, gap, Math.min(prevFont, frag.fontSize));
      }
      prevRight = frag.right;
      prevFont = frag.fontSize;
    }
    const cleaned = text.replace(/[ \t]+/g, " ").trim();
    if (cleaned) lineStrings.push(cleaned);
  }

  let result = "";
  for (const line of lineStrings) {
    result = result ? joinSmart(result, line, 10, 10) : line;
  }
  return result.trim().slice(0, MAX_EXTRACTED_CHARS);
}

export async function extractPdfTextInRect(page: PDFPageProxy, rect: PdfTextRect): Promise<string> {
  const viewport = page.getViewport({ scale: 1 });
  const content = await getCachedTextContent(page);
  return extractTextFromItems(content.items, viewport.transform, viewport.width, viewport.height, rect);
}

export function renderPdfTextLayer(
  page: PDFPageProxy,
  container: HTMLElement,
  cssWidth: number,
): { promise: Promise<void>; cancel: () => void } {
  let cancelled = false;
  let layer: InstanceType<typeof pdfjs.TextLayer> | null = null;

  const base = page.getViewport({ scale: 1 });
  const scale = cssWidth / base.width;
  const viewport = page.getViewport({ scale });
  container.style.setProperty("--total-scale-factor", String(scale));
  container.style.setProperty("--scale-round-x", "1px");
  container.style.setProperty("--scale-round-y", "1px");
  container.replaceChildren();

  const promise = (async () => {
    const content = await getCachedTextContent(page);
    if (cancelled) return;
    layer = new pdfjs.TextLayer({ textContentSource: content, container, viewport });
    await layer.render();
  })();

  return {
    promise,
    cancel() {
      cancelled = true;
      layer?.cancel();
      container.replaceChildren();
    },
  };
}
