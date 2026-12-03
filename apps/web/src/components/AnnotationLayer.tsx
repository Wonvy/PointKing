import { type CSSProperties, useMemo, useRef, useState } from "react";
import {
  type Annotation,
  type AnnotationShape,
  type Arrow,
  type ArrowAnchor,
  type Corner,
  type PagePoint,
  type RectShape,
  DRAG_THRESHOLD,
  clampPercent,
  distance,
  moveRect,
  numberAnnotations,
  resizeRect,
  toPagePoint,
} from "@shibamark/annotate";
import { KIND_COLOR_VAR, cx } from "@shibamark/ui";
import { cancelEditor, openEditor, selectAnnotation, updateArrow, updateShape } from "../actions";
import { editorState } from "../editorState";
import { lensHide, lensMove } from "../lens";
import { PAGE_WIDTH, showToast, t, useApp, useT } from "../store";
import { VISIBLE_WINDOW, isTimed, isWholeFrame } from "../video";
import { AnnotationEditor } from "./AnnotationEditor";

interface Props {
  pageId: string;
  pageHeight: number;
  zoom: number;
  creatingShape: AnnotationShape | null;
  /** Video pages only show annotations near the playhead. */
  isVideo?: boolean;
}

type DragMode = "move" | Corner | "arrow-tip" | `arrow-${ArrowAnchor}`;

const ARROW_ANCHORS: ArrowAnchor[] = ["top", "right", "bottom", "left"];

interface Drag {
  id: string;
  pointerId: number;
  mode: DragMode;
  rect: DOMRect;
  start: PagePoint;
  shape: AnnotationShape;
  moved: boolean;
}

export function AnnotationLayer({ pageId, pageHeight, zoom, creatingShape, isVideo = false }: Props) {
  const annotations = useApp((state) => state.annotations);
  const draft = useApp((state) => state.draft);
  const selectedId = useApp((state) => state.selectedId);
  const hoverId = useApp((state) => state.hoverId);
  const editingId = useApp((state) => state.editingId);
  const layerRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [preview, setPreview] = useState<{ id: string; shape: AnnotationShape } | null>(null);
  const [arrowPreview, setArrowPreview] = useState<{ id: string; arrow: Arrow } | null>(null);

  const numbers = useMemo(() => numberAnnotations(annotations), [annotations]);
  const videoTime = useApp((state) => (isVideo ? (state.playback?.time ?? 0) : null));
  const onPage = useMemo(() => {
    const list = annotations.filter(
      (annotation) =>
        annotation.pageId === pageId &&
        (videoTime === null ||
          !isTimed(annotation) ||
          annotation.id === editingId ||
          Math.abs(annotation.videoTime - videoTime) <= VISIBLE_WINDOW),
    );
    if (draft && draft.pageId === pageId) list.push(draft);
    return list;
  }, [annotations, draft, pageId, videoTime, editingId]);
  const editing = onPage.find((annotation) => annotation.id === editingId) ?? null;
  const hovered = onPage.find((annotation) => annotation.id === hoverId && annotation.id !== draft?.id) ?? null;
  const inverse = 1 / zoom;

  const startDrag = (event: React.PointerEvent<HTMLElement>, annotation: Annotation, mode: DragMode) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    const state = useApp.getState();
    if (state.editingId && state.editingId !== annotation.id) {
      if (editorState.dirty) {
        showToast(t("editorHint"));
        editorState.flash?.();
        return;
      }
      cancelEditor();
    }
    selectAnnotation(annotation.id);
    const layer = layerRef.current;
    if (!layer) return;
    const rect = layer.getBoundingClientRect();
    drag.current = {
      id: annotation.id,
      pointerId: event.pointerId,
      mode,
      rect,
      start: toPagePoint(event.clientX, event.clientY, rect),
      shape: annotation.shape,
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const moveDrag = (event: React.PointerEvent<HTMLElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const point = toPagePoint(event.clientX, event.clientY, current.rect);
    if (!current.moved && distance(point, current.start) < DRAG_THRESHOLD) return;
    current.moved = true;
    lensMove(event.clientX, event.clientY, pageId, true);
    if (current.mode.startsWith("arrow")) {
      setArrowPreview({ id: current.id, arrow: dragArrow(current, point, annotations) });
      return;
    }
    setPreview({ id: current.id, shape: dragShape(current, point) });
  };

  const endDrag = (event: React.PointerEvent<HTMLElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    drag.current = null;
    lensHide();
    const point = toPagePoint(event.clientX, event.clientY, current.rect);
    if (current.moved && current.mode.startsWith("arrow")) {
      const shape = current.shape;
      // Dropping the tip back inside its box removes the arrow.
      const inside =
        shape.type === "rect" &&
        point.x >= shape.x &&
        point.x <= shape.x + shape.width &&
        point.y >= shape.y &&
        point.y <= shape.y + shape.height;
      updateArrow(current.id, inside ? null : dragArrow(current, point, annotations));
    } else if (current.moved) {
      updateShape(current.id, dragShape(current, point));
    }
    setPreview(null);
    setArrowPreview(null);
  };

  const dragHandlers = (annotation: Annotation, mode: DragMode) => ({
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => startDrag(event, annotation, mode),
    onPointerMove: moveDrag,
    onPointerUp: endDrag,
    onPointerCancel: endDrag,
  });

  return (
    <div ref={layerRef} className="anno-layer" style={{ ["--inv" as string]: inverse } as CSSProperties}>
      <svg className="anno-arrows" viewBox={`0 0 ${PAGE_WIDTH} ${pageHeight}`} preserveAspectRatio="none" aria-hidden="true">
        {onPage.map((annotation) => {
          const shape = preview?.id === annotation.id ? preview.shape : annotation.shape;
          const arrow = arrowPreview?.id === annotation.id ? arrowPreview.arrow : annotation.arrow;
          if (!arrow || shape.type !== "rect") return null;
          return (
            <ArrowPath
              key={annotation.id}
              rect={shape}
              arrow={arrow}
              pageHeight={pageHeight}
              zoom={zoom}
              color={KIND_COLOR_VAR[annotation.kind]}
            />
          );
        })}
      </svg>

      {onPage.map((annotation) => {
        const shape = preview?.id === annotation.id ? preview.shape : annotation.shape;
        const isDraft = draft?.id === annotation.id;
        const number = numbers.get(annotation.id);
        const className = cx(
          "anno-ui",
          shape.type === "rect" ? "anno-rect" : "anno-pin",
          `kind-${annotation.kind}`,
          selectedId === annotation.id && "is-selected",
          hoverId === annotation.id && "is-hover",
          isDraft && "is-draft",
          isWholeFrame(annotation) && "is-frame",
        );
        const style = { ["--c" as string]: KIND_COLOR_VAR[annotation.kind] } as CSSProperties;
        if (shape.type === "point") {
          return (
            <div
              key={annotation.id}
              className={className}
              style={{ ...style, left: `${shape.x}%`, top: `${shape.y}%` }}
              onPointerEnter={() => useApp.setState({ hoverId: annotation.id })}
              onPointerLeave={() => useApp.setState({ hoverId: null })}
              onDoubleClick={() => openEditor(annotation.id)}
              {...dragHandlers(annotation, "move")}
            >
              <span className="anno-badge">{number ?? "+"}</span>
            </div>
          );
        }
        return (
          <div
            key={annotation.id}
            className={className}
            style={{ ...style, left: `${shape.x}%`, top: `${shape.y}%`, width: `${shape.width}%`, height: `${shape.height}%` }}
            onPointerEnter={() => useApp.setState({ hoverId: annotation.id })}
            onPointerLeave={() => useApp.setState({ hoverId: null })}
            onDoubleClick={() => openEditor(annotation.id)}
            {...dragHandlers(annotation, "move")}
          >
            <span className="anno-badge">{number ?? "+"}</span>
            {selectedId === annotation.id && !isDraft && editingId !== annotation.id && (
              <>
                <span className="anno-handle tl" {...dragHandlers(annotation, "top-left")} />
                <span className="anno-handle br" {...dragHandlers(annotation, "bottom-right")} />
                {!isWholeFrame(annotation) &&
                  ARROW_ANCHORS.map((anchor) => (
                    <span
                      key={anchor}
                      className={`anno-anchor at-${anchor}`}
                      title={t("arrowHandle")}
                      {...dragHandlers(annotation, `arrow-${anchor}`)}
                    />
                  ))}
              </>
            )}
          </div>
        );
      })}

      {onPage.map((annotation) => {
        const arrow = arrowPreview?.id === annotation.id ? arrowPreview.arrow : annotation.arrow;
        if (!arrow || selectedId !== annotation.id || editingId === annotation.id) return null;
        return (
          <span
            key={`tip-${annotation.id}`}
            className="anno-ui anno-arrow-tip"
            title={t("arrowTip")}
            style={{ left: `${arrow.x}%`, top: `${arrow.y}%`, ["--c" as string]: KIND_COLOR_VAR[annotation.kind] } as CSSProperties}
            {...dragHandlers(annotation, "arrow-tip")}
          />
        );
      })}

      {hovered && !preview && hovered.id !== editingId && (
        <AnnotationTip annotation={hovered} number={numbers.get(hovered.id)} />
      )}

      {creatingShape?.type === "rect" && (
        <div
          className="anno-rect is-creating"
          style={{
            left: `${creatingShape.x}%`,
            top: `${creatingShape.y}%`,
            width: `${creatingShape.width}%`,
            height: `${creatingShape.height}%`,
          }}
        />
      )}

      {editing && (
        <EditorAnchor shape={preview?.id === editing.id ? preview.shape : editing.shape} zoom={zoom}>
          <AnnotationEditor key={editing.id} annotation={editing} isNew={draft?.id === editing.id} />
        </EditorAnchor>
      )}
    </div>
  );
}

function dragArrow(current: Drag, point: PagePoint, annotations: readonly Annotation[]): Arrow {
  const existing = annotations.find((annotation) => annotation.id === current.id)?.arrow;
  const anchor: ArrowAnchor =
    current.mode === "arrow-tip" ? (existing?.anchor ?? "top") : (current.mode.slice("arrow-".length) as ArrowAnchor);
  return { x: point.x, y: point.y, anchor, width: existing?.width ?? 0.75 };
}

function dragShape(current: Drag, point: PagePoint): AnnotationShape {
  const dx = point.x - current.start.x;
  const dy = point.y - current.start.y;
  const shape = current.shape;
  if (shape.type === "point") {
    return { type: "point", x: clampPercent(shape.x + dx), y: clampPercent(shape.y + dy) };
  }
  if (current.mode === "move") return moveRect(shape, dx, dy);
  if (current.mode === "top-left" || current.mode === "bottom-right") return resizeRect(shape, current.mode, point);
  return shape;
}

/** Small read-only card shown while hovering an annotation on the page. */
function AnnotationTip({ annotation, number }: { annotation: Annotation; number: number | undefined }) {
  const t = useT();
  const shape = annotation.shape;
  const style = {
    left: `${shape.x}%`,
    top: `${shape.y}%`,
    ["--c" as string]: KIND_COLOR_VAR[annotation.kind],
  } as CSSProperties;
  return (
    <div className={cx("anno-tip", shape.type === "point" ? "at-point" : "at-rect")} style={style} aria-hidden="true">
      <div className="anno-tip-card">
        <div className="anno-tip-head">
          <i />
          <b>
            {number ? `${number} · ` : ""}
            {t(`kind.${annotation.kind}`)}
          </b>
        </div>
        {annotation.edit && (
          <div className="diff">
            <del>{annotation.edit.from || "—"}</del>
            <span>→</span>
            <ins>{annotation.edit.to || "—"}</ins>
          </div>
        )}
        {annotation.text && <p>{annotation.text}</p>}
        {annotation.images.length > 0 && (
          <div className="anno-tip-images">
            {annotation.images.slice(0, 3).map((src, index) => (
              <img key={index} src={src} alt="" />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Editor width in CSS pixels; keep in sync with `.editor` in styles.css. */
const EDITOR_WIDTH = 304;

/**
 * Opens the editor just below the annotation, left-aligned with it. It flips
 * to right-aligned when it would run off the page, and above when the
 * annotation sits near the bottom.
 */
function EditorAnchor({ shape, zoom, children }: { shape: AnnotationShape; zoom: number; children: React.ReactNode }) {
  const left = shape.x;
  const right = shape.type === "rect" ? shape.x + shape.width : shape.x;
  const bottom = shape.type === "rect" ? shape.y + shape.height : shape.y;
  const editorPercent = (EDITOR_WIDTH / (PAGE_WIDTH * zoom)) * 100;
  const flipX = left + editorPercent > 100 && right - editorPercent >= 0;
  const flipY = bottom > 75;
  const style: CSSProperties = {
    left: `${flipX ? right : left}%`,
    top: `${flipY ? shape.y : bottom}%`,
  };
  return (
    <div className={cx("editor-anchor", flipX && "flip-x", flipY && "flip-y")} style={style}>
      {children}
    </div>
  );
}

function ArrowPath({
  rect,
  arrow,
  pageHeight,
  zoom,
  color,
}: {
  rect: RectShape;
  arrow: Arrow;
  pageHeight: number;
  zoom: number;
  color: string;
}) {
  const sx = PAGE_WIDTH / 100;
  const sy = pageHeight / 100;
  const start = arrowStart(rect, arrow.anchor);
  const x1 = start.x * sx;
  const y1 = start.y * sy;
  const x2 = arrow.x * sx;
  const y2 = arrow.y * sy;
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const head = 13 / zoom;
  const left = { x: x2 - head * Math.cos(angle - 0.45), y: y2 - head * Math.sin(angle - 0.45) };
  const right = { x: x2 - head * Math.cos(angle + 0.45), y: y2 - head * Math.sin(angle + 0.45) };
  return (
    <g style={{ color }}>
      <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="currentColor" strokeWidth={Math.max(1.5, arrow.width * 2)} vectorEffect="non-scaling-stroke" />
      <polygon points={`${x2},${y2} ${left.x},${left.y} ${right.x},${right.y}`} fill="currentColor" />
    </g>
  );
}

function arrowStart(rect: RectShape, anchor: Arrow["anchor"]): { x: number; y: number } {
  if (anchor === "right") return { x: rect.x + rect.width, y: rect.y + rect.height / 2 };
  if (anchor === "bottom") return { x: rect.x + rect.width / 2, y: rect.y + rect.height };
  if (anchor === "left") return { x: rect.x, y: rect.y + rect.height / 2 };
  return { x: rect.x + rect.width / 2, y: rect.y };
}
