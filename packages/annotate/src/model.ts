/**
 * Annotation model for PointKing 2.0.
 *
 * Coordinates are percentages (0–100) of the page they belong to, the same
 * convention the legacy app used, so old data maps over without rescaling.
 */

export type AnnotationKind = "suggest" | "edit" | "delete";

/** 待修改 → 已修改 → 已确认 */
export type AnnotationStatus = "open" | "done" | "confirmed";

export const ANNOTATION_KINDS: readonly AnnotationKind[] = ["suggest", "edit", "delete"];
export const ANNOTATION_STATUSES: readonly AnnotationStatus[] = ["open", "done", "confirmed"];

export interface PointShape {
  type: "point";
  x: number;
  y: number;
}

export interface RectShape {
  type: "rect";
  x: number;
  y: number;
  width: number;
  height: number;
}

export type AnnotationShape = PointShape | RectShape;

export type ArrowAnchor = "top" | "right" | "bottom" | "left";

export interface Arrow {
  /** Arrow tip, in page percentages. */
  x: number;
  y: number;
  /** Side of the box the arrow leaves from. */
  anchor: ArrowAnchor;
  width: number;
}

export interface TextEdit {
  from: string;
  to: string;
}

export interface Reply {
  id: string;
  author: string;
  text: string;
  createdAt: number;
}

export interface Annotation {
  id: string;
  pageId: string;
  shape: AnnotationShape;
  kind: AnnotationKind;
  /** Free text: the suggestion itself, or a note next to an edit/delete. */
  text: string;
  /** Present when kind === "edit" and the author filled in both sides. */
  edit?: TextEdit;
  /** Reference images as data URLs (pasted into the editor). */
  images: string[];
  /** Caret offset in `text` where each image was pasted (legacy feature). */
  imageAnchors?: number[];
  arrow?: Arrow;
  /** Seconds into a video page; absent for still pages. */
  videoTime?: number;
  status: AnnotationStatus;
  author?: string;
  replies: Reply[];
  createdAt: number;
  updatedAt: number;
}

export interface NewAnnotationInput {
  pageId: string;
  shape: AnnotationShape;
  kind?: AnnotationKind;
  text?: string;
  edit?: TextEdit;
  images?: string[];
  author?: string;
  videoTime?: number;
  now?: number;
  id?: string;
}

export function createId(prefix = "a"): string {
  const random = globalThis.crypto?.randomUUID?.();
  if (random) return random;
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createAnnotation(input: NewAnnotationInput): Annotation {
  const now = input.now ?? Date.now();
  const annotation: Annotation = {
    id: input.id ?? createId(),
    pageId: String(input.pageId),
    shape: normalizeShape(input.shape),
    kind: input.kind ?? "suggest",
    text: input.text ?? "",
    images: input.images ? [...input.images] : [],
    status: "open",
    replies: [],
    createdAt: now,
    updatedAt: now,
  };
  if (input.edit) annotation.edit = { ...input.edit };
  if (input.author) annotation.author = input.author;
  if (Number.isFinite(input.videoTime)) annotation.videoTime = input.videoTime;
  return annotation;
}

/**
 * An annotation is worth keeping when it says something: a delete mark speaks
 * for itself, everything else needs text, a filled-in edit or an image.
 */
export function isCommittable(annotation: Pick<Annotation, "kind" | "text" | "edit" | "images">): boolean {
  if (annotation.kind === "delete") return true;
  if (annotation.text.trim()) return true;
  if (annotation.edit && (annotation.edit.from.trim() || annotation.edit.to.trim())) return true;
  return annotation.images.length > 0;
}

/** Display order: page number, then video time, then creation order. */
export function compareForDisplay(a: Annotation, b: Annotation): number {
  const pageDelta = pageOrder(a.pageId) - pageOrder(b.pageId);
  if (pageDelta) return pageDelta;
  const aVideo = Number.isFinite(a.videoTime);
  const bVideo = Number.isFinite(b.videoTime);
  if (aVideo && bVideo) {
    const timeDelta = (a.videoTime as number) - (b.videoTime as number);
    if (timeDelta) return timeDelta;
  } else if (aVideo !== bVideo) {
    return aVideo ? -1 : 1;
  }
  return a.createdAt - b.createdAt;
}

function pageOrder(pageId: string): number {
  const value = Number(pageId);
  return Number.isFinite(value) ? value : Number.MAX_SAFE_INTEGER;
}

/** Stable 1-based numbers shown on badges and in the list. */
export function numberAnnotations(annotations: readonly Annotation[]): Map<string, number> {
  return new Map(
    [...annotations].sort(compareForDisplay).map((annotation, index) => [annotation.id, index + 1]),
  );
}

export function touch(annotation: Annotation, now = Date.now()): Annotation {
  return { ...annotation, updatedAt: Math.max(now, annotation.createdAt) };
}

export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

export function normalizeShape(shape: AnnotationShape): AnnotationShape {
  if (shape.type === "point") {
    return { type: "point", x: clampPercent(shape.x), y: clampPercent(shape.y) };
  }
  const x = clampPercent(shape.x);
  const y = clampPercent(shape.y);
  return {
    type: "rect",
    x,
    y,
    width: Math.min(100 - x, Math.max(0, finiteOr(shape.width, 0))),
    height: Math.min(100 - y, Math.max(0, finiteOr(shape.height, 0))),
  };
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

/** The point a badge or editor should attach to. */
export function anchorPoint(shape: AnnotationShape): { x: number; y: number } {
  if (shape.type === "point") return { x: shape.x, y: shape.y };
  return { x: shape.x + shape.width, y: shape.y };
}

/**
 * Validates data coming from storage or the network. Returns null for
 * anything that is not a usable annotation.
 */
export function parseAnnotation(raw: unknown): Annotation | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const shape = parseShape(value.shape);
  if (!shape || typeof value.id !== "string" || !value.id) return null;
  const kind = ANNOTATION_KINDS.includes(value.kind as AnnotationKind) ? (value.kind as AnnotationKind) : "suggest";
  const status = ANNOTATION_STATUSES.includes(value.status as AnnotationStatus)
    ? (value.status as AnnotationStatus)
    : "open";
  const createdAt = toTimestamp(value.createdAt) ?? Date.now();
  const annotation: Annotation = {
    id: value.id,
    pageId: String(value.pageId ?? "1"),
    shape,
    kind,
    text: typeof value.text === "string" ? value.text : "",
    images: Array.isArray(value.images) ? value.images.filter((item): item is string => typeof item === "string") : [],
    status,
    replies: Array.isArray(value.replies) ? value.replies.map(parseReply).filter((item): item is Reply => !!item) : [],
    createdAt,
    updatedAt: Math.max(createdAt, toTimestamp(value.updatedAt) ?? createdAt),
  };
  const edit = parseEdit(value.edit);
  if (edit) annotation.edit = edit;
  if (Array.isArray(value.imageAnchors)) {
    annotation.imageAnchors = value.imageAnchors.map((item) => Math.max(0, Number(item) || 0));
  }
  const arrow = parseArrow(value.arrow);
  if (arrow) annotation.arrow = arrow;
  if (typeof value.videoTime === "number" && Number.isFinite(value.videoTime)) annotation.videoTime = value.videoTime;
  if (typeof value.author === "string" && value.author) annotation.author = value.author;
  return annotation;
}

function parseShape(raw: unknown): AnnotationShape | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const x = Number(value.x);
  const y = Number(value.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (value.type === "point") return normalizeShape({ type: "point", x, y });
  if (value.type === "rect") {
    return normalizeShape({ type: "rect", x, y, width: Number(value.width), height: Number(value.height) });
  }
  return null;
}

function parseEdit(raw: unknown): TextEdit | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const from = typeof value.from === "string" ? value.from : "";
  const to = typeof value.to === "string" ? value.to : "";
  return from || to ? { from, to } : null;
}

const ARROW_ANCHORS: readonly ArrowAnchor[] = ["top", "right", "bottom", "left"];

function parseArrow(raw: unknown): Arrow | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const x = Number(value.x);
  const y = Number(value.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return {
    x: clampPercent(x),
    y: clampPercent(y),
    anchor: ARROW_ANCHORS.includes(value.anchor as ArrowAnchor) ? (value.anchor as ArrowAnchor) : "top",
    width: Number(value.width) > 0 ? Number(value.width) : 0.75,
  };
}

function parseReply(raw: unknown): Reply | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.text !== "string" || !value.text.trim()) return null;
  return {
    id: typeof value.id === "string" && value.id ? value.id : createId("r"),
    author: typeof value.author === "string" ? value.author : "",
    text: value.text,
    createdAt: toTimestamp(value.createdAt) ?? Date.now(),
  };
}

function toTimestamp(value: unknown): number | null {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}
