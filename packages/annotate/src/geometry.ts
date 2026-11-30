import { type RectShape, clampPercent } from "./model";

export interface PagePoint {
  x: number;
  y: number;
}

/** Distance in page percent below which a press counts as a click, not a drag. */
export const DRAG_THRESHOLD = 0.8;
/** Smallest box a drag can produce, in page percent. */
export const MIN_RECT_SIZE = 1;

/** Converts a client (screen) position to page percentages. */
export function toPagePoint(
  clientX: number,
  clientY: number,
  pageRect: { left: number; top: number; width: number; height: number },
): PagePoint {
  return {
    x: clampPercent(((clientX - pageRect.left) / pageRect.width) * 100),
    y: clampPercent(((clientY - pageRect.top) / pageRect.height) * 100),
  };
}

export function distance(a: PagePoint, b: PagePoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Box spanned by two corners, in any drag direction. */
export function rectFromPoints(a: PagePoint, b: PagePoint): RectShape {
  const x = clampPercent(Math.min(a.x, b.x));
  const y = clampPercent(Math.min(a.y, b.y));
  return {
    type: "rect",
    x,
    y,
    width: Math.min(100 - x, Math.abs(a.x - b.x)),
    height: Math.min(100 - y, Math.abs(a.y - b.y)),
  };
}

/** Moves a box, keeping it fully on the page. */
export function moveRect(rect: RectShape, dx: number, dy: number): RectShape {
  return {
    ...rect,
    x: Math.min(100 - rect.width, Math.max(0, rect.x + dx)),
    y: Math.min(100 - rect.height, Math.max(0, rect.y + dy)),
  };
}

export type Corner = "top-left" | "bottom-right";

/** Drags one corner of a box to `point`, keeping the opposite corner fixed. */
export function resizeRect(rect: RectShape, corner: Corner, point: PagePoint): RectShape {
  const fixed =
    corner === "bottom-right" ? { x: rect.x, y: rect.y } : { x: rect.x + rect.width, y: rect.y + rect.height };
  const next = rectFromPoints(fixed, point);
  return {
    ...next,
    width: Math.max(MIN_RECT_SIZE, next.width),
    height: Math.max(MIN_RECT_SIZE, next.height),
  };
}
