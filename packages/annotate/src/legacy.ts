/**
 * Converts annotations saved by the legacy PointKing app (script.js) into the
 * 2.0 model. Legacy records look like:
 *
 *   { id, type: "mark" | "text", pageId, x, y, width?, height?, text,
 *     intent: "suggestion" | "editText" | "deleteContent", color,
 *     images?, imageAnchors?, arrowX?, arrowY?, arrowAnchor?, arrowWidth?,
 *     videoTime?, createdAt, updatedAt, draft? }
 */
import {
  type Annotation,
  type AnnotationKind,
  type ArrowAnchor,
  type TextEdit,
  clampPercent,
  createId,
  normalizeShape,
} from "./model";

const KIND_BY_INTENT: Record<string, AnnotationKind> = {
  suggestion: "suggest",
  editText: "edit",
  deleteContent: "delete",
};

const INTENT_BY_KIND: Record<AnnotationKind, string> = {
  suggest: "suggestion",
  edit: "editText",
  delete: "deleteContent",
};

const EDIT_PATTERN = /^\s*(.+?)\s*(?:→|->|=>|改为|改成|换成)\s*(.+?)\s*$/s;

/** Legacy edit notes were free text; recover "A → B" when it was written that way. */
export function splitEditText(text: string): TextEdit | null {
  const match = EDIT_PATTERN.exec(text);
  if (!match) return null;
  const from = (match[1] ?? "").trim();
  const to = (match[2] ?? "").trim();
  return from && to ? { from, to } : null;
}

export function fromLegacyAnnotation(raw: unknown): Annotation | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (value.draft === true || value.preview === true) return null;
  if (value.type !== "mark" && value.type !== "text") return null;

  const x = Number(value.x);
  const y = Number(value.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;

  const shape =
    value.type === "mark"
      ? normalizeShape({ type: "rect", x, y, width: Number(value.width) || 0, height: Number(value.height) || 0 })
      : normalizeShape({ type: "point", x, y });

  const kind = KIND_BY_INTENT[String(value.intent)] ?? "suggest";
  const text = typeof value.text === "string" ? value.text : "";
  const images = Array.isArray(value.images)
    ? value.images.filter((item): item is string => typeof item === "string" && item.length > 0)
    : [];

  // Legacy only kept items that said something (or were delete marks).
  if (kind !== "delete" && !text.trim() && images.length === 0) return null;

  const createdAt = positive(value.createdAt) ?? positive(value.updatedAt) ?? Date.now();
  const annotation: Annotation = {
    id: typeof value.id === "string" && value.id ? value.id : createId(),
    pageId: String(value.pageId ?? "1"),
    shape,
    kind,
    text,
    images,
    status: "open",
    replies: [],
    createdAt,
    updatedAt: Math.max(createdAt, positive(value.updatedAt) ?? createdAt),
  };

  if (kind === "edit") {
    const edit = splitEditText(text);
    if (edit) {
      annotation.edit = edit;
      annotation.text = "";
    }
  }
  if (Array.isArray(value.imageAnchors)) {
    annotation.imageAnchors = value.imageAnchors.map((item) => Math.max(0, Number(item) || 0));
  }
  const arrowX = Number(value.arrowX);
  const arrowY = Number(value.arrowY);
  if (shape.type === "rect" && Number.isFinite(arrowX) && Number.isFinite(arrowY)) {
    const anchor = ["top", "right", "bottom", "left"].includes(String(value.arrowAnchor))
      ? (value.arrowAnchor as ArrowAnchor)
      : "top";
    annotation.arrow = {
      x: clampPercent(arrowX),
      y: clampPercent(arrowY),
      anchor,
      width: Number(value.arrowWidth) > 0 ? Number(value.arrowWidth) : 0.75,
    };
  }
  if (typeof value.videoTime === "number" && Number.isFinite(value.videoTime)) {
    annotation.videoTime = value.videoTime;
  }
  return annotation;
}

export function fromLegacyAnnotations(raw: unknown): Annotation[] {
  if (!Array.isArray(raw)) return [];
  return raw.map(fromLegacyAnnotation).filter((item): item is Annotation => item !== null);
}

/** Inverse mapping, used when 2.0 data has to be read by the legacy share server. */
export function toLegacyAnnotation(annotation: Annotation): Record<string, unknown> {
  const text =
    annotation.kind === "edit" && annotation.edit
      ? [`${annotation.edit.from} → ${annotation.edit.to}`, annotation.text].filter(Boolean).join("\n")
      : annotation.text;
  const base: Record<string, unknown> = {
    id: annotation.id,
    pageId: annotation.pageId,
    text,
    intent: INTENT_BY_KIND[annotation.kind],
    createdAt: annotation.createdAt,
    updatedAt: annotation.updatedAt,
  };
  if (annotation.images.length) base.images = [...annotation.images];
  if (annotation.imageAnchors) base.imageAnchors = [...annotation.imageAnchors];
  if (Number.isFinite(annotation.videoTime)) base.videoTime = annotation.videoTime;
  if (annotation.shape.type === "point") {
    return { ...base, type: "text", x: annotation.shape.x, y: annotation.shape.y };
  }
  const rect = { ...base, type: "mark", ...pickRect(annotation.shape) };
  if (annotation.arrow) {
    Object.assign(rect, {
      arrowX: annotation.arrow.x,
      arrowY: annotation.arrow.y,
      arrowAnchor: annotation.arrow.anchor,
      arrowWidth: annotation.arrow.width,
    });
  }
  return rect;
}

function pickRect(shape: { x: number; y: number; width: number; height: number }) {
  return { x: shape.x, y: shape.y, width: shape.width, height: shape.height };
}

function positive(value: unknown): number | null {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}
