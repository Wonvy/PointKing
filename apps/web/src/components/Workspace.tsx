import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  type AnnotationShape,
  DRAG_THRESHOLD,
  MIN_RECT_SIZE,
  anchorPoint,
  distance,
  rectFromPoints,
  toPagePoint,
} from "@pointking/annotate";
import type { PageSource } from "@pointking/viewer";
import { beginDraft, cancelEditor, clampZoom, setView } from "../actions";
import { lensHide, lensHold, lensMove } from "../lens";
import { player } from "../video";
import { editorState } from "../editorState";
import { PAGE_GAP, PAGE_WIDTH, showToast, t, useApp } from "../store";
import { AnnotationLayer } from "./AnnotationLayer";
import { BoardEmpty, EmptyState } from "./EmptyState";
import { PageView } from "./PageView";

type Gesture =
  | { type: "pan"; pointerId: number; startX: number; startY: number; origin: { x: number; y: number }; moved: boolean }
  | {
      type: "create";
      pointerId: number;
      pageId: string;
      rect: DOMRect;
      start: { x: number; y: number };
      shape: AnnotationShape | null;
      video: boolean;
    };

let viewportElement: HTMLDivElement | null = null;

/**
 * The viewport captures the pointer during gestures, so click and dblclick
 * events report the viewport as their target. Look up what is really under
 * the pointer instead.
 */
function elementAt(clientX: number, clientY: number): HTMLElement | null {
  const element = document.elementFromPoint(clientX, clientY);
  return element instanceof HTMLElement ? element : null;
}

/** Zooms around the centre of the canvas (toolbar buttons and keyboard). */
export function zoomByStep(direction: 1 | -1): void {
  if (!viewportElement) return;
  const { zoom } = useApp.getState();
  zoomAround(viewportElement.clientWidth / 2, viewportElement.clientHeight / 2, zoom * (direction > 0 ? 1.25 : 0.8));
}

function zoomAround(viewX: number, viewY: number, nextZoom: number): void {
  const { zoom, pan } = useApp.getState();
  const target = clampZoom(nextZoom);
  const ratio = target / zoom;
  setView(target, { x: viewX - (viewX - pan.x) * ratio, y: viewY - (viewY - pan.y) * ratio });
}

export function Workspace() {
  const loaded = useApp((state) => state.loaded);
  const loading = useApp((state) => state.loading);
  const zoom = useApp((state) => state.zoom);
  const pan = useApp((state) => state.pan);
  const tool = useApp((state) => state.tool);
  const viewRequest = useApp((state) => state.viewRequest);
  const viewportRef = useRef<HTMLDivElement>(null);
  const columnRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const spaceDown = useRef(false);
  const [creating, setCreating] = useState<{ pageId: string; shape: AnnotationShape } | null>(null);
  const [panning, setPanning] = useState(false);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const pendingToggle = useRef<number | undefined>(undefined);

  /** A single click on a video plays/pauses, unless a double-click follows. */
  const scheduleToggle = () => {
    window.clearTimeout(pendingToggle.current);
    pendingToggle.current = window.setTimeout(() => player.toggle(), 220);
  };
  const cancelToggle = () => window.clearTimeout(pendingToggle.current);

  useEffect(() => {
    viewportElement = viewportRef.current;
    return () => {
      viewportElement = null;
    };
  });

  // Space held = temporary hand tool, like the legacy app and most design tools.
  useEffect(() => {
    const isTyping = (target: EventTarget | null) =>
      target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
    const down = (event: KeyboardEvent) => {
      if (event.code === "Space" && !isTyping(event.target) && player.active && !useApp.getState().tour.open) {
        // In a video, Space plays and pauses (as in the legacy app) instead of panning.
        event.preventDefault();
        if (!event.repeat && !useApp.getState().editingId) player.toggle();
        return;
      }
      if (event.code === "Space" && !isTyping(event.target)) {
        event.preventDefault();
        if (!spaceDown.current) {
          spaceDown.current = true;
          setSpaceHeld(true);
        }
      }
    };
    const up = (event: KeyboardEvent) => {
      if (event.code === "Space") {
        spaceDown.current = false;
        setSpaceHeld(false);
      }
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);

  // Ctrl/⌘ + wheel (and trackpad pinch) zooms at the pointer; plain wheel pans.
  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      if ((event.target as HTMLElement).closest(".editor textarea")) return;
      event.preventDefault();
      const { zoom: currentZoom, pan: currentPan } = useApp.getState();
      const unit = event.deltaMode === 1 ? 16 : 1;
      if (event.ctrlKey || event.metaKey) {
        const rect = element.getBoundingClientRect();
        const delta = Math.max(-60, Math.min(60, event.deltaY * unit));
        zoomAround(event.clientX - rect.left, event.clientY - rect.top, currentZoom * Math.exp(-delta * 0.006));
      } else {
        setView(currentZoom, { x: currentPan.x - event.deltaX * unit, y: currentPan.y - event.deltaY * unit });
      }
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, []);

  const fit = useCallback(() => {
    const element = viewportRef.current;
    const pages = useApp.getState().loaded?.pages;
    const first = pages?.[0];
    if (!element || !first || !pages) return;
    const width = element.clientWidth;
    const height = element.clientHeight;
    const firstHeight = (PAGE_WIDTH * first.height) / first.width;
    let nextZoom = (width - 96) / PAGE_WIDTH;
    if (pages.length === 1) nextZoom = Math.min(nextZoom, (height - 96) / firstHeight);
    nextZoom = clampZoom(Math.min(nextZoom, 1.5));
    setView(nextZoom, {
      x: (width - PAGE_WIDTH * nextZoom) / 2,
      y: pages.length === 1 ? Math.max(48, (height - firstHeight * nextZoom) / 2) : 48,
    });
  }, []);

  useLayoutEffect(() => {
    if (!viewRequest) return;
    const element = viewportRef.current;
    const column = columnRef.current;
    if (viewRequest.type === "fit") {
      fit();
      return;
    }
    if (!element || !column || !viewRequest.id) return;
    const { zoom: currentZoom, pan: currentPan, annotations, draft } = useApp.getState();
    if (viewRequest.type === "focus-page") {
      const page = column.querySelector<HTMLElement>(`[data-page-id="${CSS.escape(viewRequest.id)}"]`);
      if (page) setView(currentZoom, { x: currentPan.x, y: 48 - page.offsetTop * currentZoom });
      return;
    }
    const annotation = [...annotations, ...(draft ? [draft] : [])].find((item) => item.id === viewRequest.id);
    if (!annotation) return;
    const page = column.querySelector<HTMLElement>(`[data-page-id="${CSS.escape(annotation.pageId)}"]`);
    if (!page) return;
    const point = anchorPoint(annotation.shape);
    const center =
      annotation.shape.type === "rect"
        ? { x: annotation.shape.x + annotation.shape.width / 2, y: annotation.shape.y + annotation.shape.height / 2 }
        : point;
    const px = page.offsetLeft + (center.x / 100) * page.offsetWidth;
    const py = page.offsetTop + (center.y / 100) * page.offsetHeight;
    const viewPoint = { x: px * currentZoom + currentPan.x, y: py * currentZoom + currentPan.y };
    const margin = 80;
    const inView =
      viewPoint.x > margin &&
      viewPoint.y > margin &&
      viewPoint.x < element.clientWidth - margin &&
      viewPoint.y < element.clientHeight - margin;
    if (!inView) {
      setView(currentZoom, { x: element.clientWidth / 2 - px * currentZoom, y: element.clientHeight / 2 - py * currentZoom });
    }
  }, [viewRequest, fit]);

  // Refit when the window size changes and the user has not moved the view yet.
  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    let lastWidth = element.clientWidth;
    const observer = new ResizeObserver(() => {
      if (Math.abs(element.clientWidth - lastWidth) > 40 && useApp.getState().loaded?.pages.length === 1) fit();
      lastWidth = element.clientWidth;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [fit]);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.button !== 1) return;
    const target = event.target as HTMLElement;
    if (target.closest(".anno-ui, .editor, .page-tools")) return;

    const state = useApp.getState();
    if (state.editingId && event.button === 0) {
      // First click outside an open editor closes it instead of starting something new.
      if (editorState.dirty) {
        showToast(t("editorHint"));
        editorState.flash?.();
      } else {
        cancelEditor();
      }
      return;
    }

    const page = target.closest<HTMLElement>("[data-page-id]");
    const wantsPan = event.button === 1 || spaceDown.current || state.tool === "view" || !page;
    event.currentTarget.setPointerCapture(event.pointerId);
    if (wantsPan || !page) {
      gesture.current = {
        type: "pan",
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        origin: state.pan,
        moved: false,
      };
      setPanning(true);
      return;
    }
    const rect = page.getBoundingClientRect();
    lensHold(event.clientX, event.clientY, page.dataset.pageId ?? "1");
    gesture.current = {
      type: "create",
      pointerId: event.pointerId,
      pageId: page.dataset.pageId ?? "1",
      rect,
      start: toPagePoint(event.clientX, event.clientY, rect),
      shape: null,
      video: page.dataset.media === "video",
    };
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const current = gesture.current;
    if (!current || current.pointerId !== event.pointerId) return;
    if (current.type === "pan") {
      const dx = event.clientX - current.startX;
      const dy = event.clientY - current.startY;
      if (Math.abs(dx) + Math.abs(dy) > 3) current.moved = true;
      setView(useApp.getState().zoom, { x: current.origin.x + dx, y: current.origin.y + dy });
      return;
    }
    const point = toPagePoint(event.clientX, event.clientY, current.rect);
    lensMove(event.clientX, event.clientY, current.pageId, current.shape !== null);
    if (!current.shape && distance(point, current.start) < DRAG_THRESHOLD) return;
    if (!current.shape && current.video) {
      // Freeze the frame being marked.
      cancelToggle();
      player.pause();
    }
    current.shape = rectFromPoints(current.start, point);
    setCreating({ pageId: current.pageId, shape: current.shape });
  };

  const finishGesture = (event: React.PointerEvent<HTMLDivElement>, cancelled = false) => {
    const current = gesture.current;
    if (!current || current.pointerId !== event.pointerId) return;
    gesture.current = null;
    lensHide();
    setPanning(false);
    setCreating(null);
    if (current.type === "pan") {
      if (!current.moved && !cancelled) {
        useApp.setState({ selectedId: null });
        if (elementAt(event.clientX, event.clientY)?.closest('[data-media="video"]')) scheduleToggle();
      }
      return;
    }
    if (cancelled) return;
    const shape = current.shape;
    if (current.video && !shape) {
      scheduleToggle();
      return;
    }
    if (shape && shape.type === "rect" && shape.width >= MIN_RECT_SIZE && shape.height >= MIN_RECT_SIZE) {
      beginDraft(current.pageId, shape);
    } else {
      beginDraft(current.pageId, { type: "point", x: current.start.x, y: current.start.y });
    }
  };

  const onDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = elementAt(event.clientX, event.clientY);
    if (!target || target.closest(".anno-ui, .editor, .page-tools, .dock, .canvas-hint")) return;
    const page = target.closest<HTMLElement>("[data-page-id]");
    if (!page) return;
    const isVideo = page.dataset.media === "video";
    if (useApp.getState().tool !== "view" && !isVideo) return;
    cancelToggle();
    const point = toPagePoint(event.clientX, event.clientY, page.getBoundingClientRect());
    beginDraft(page.dataset.pageId ?? "1", { type: "point", x: point.x, y: point.y });
  };

  const cursor = panning ? "is-panning" : spaceHeld || tool === "view" ? "is-hand" : "is-annotating";

  return (
    <div
      ref={viewportRef}
      className={`viewport ${cursor}`}
      data-tour="canvas"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => finishGesture(event)}
      onPointerCancel={(event) => finishGesture(event, true)}
      onDoubleClick={onDoubleClick}
    >
      {loaded && loaded.pages.length === 0 ? (
        <BoardEmpty />
      ) : loaded ? (
        <div className="surface" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}>
          <div ref={columnRef} className="page-column" style={{ width: PAGE_WIDTH, gap: PAGE_GAP }}>
            {loaded.pages.map((page: PageSource) => (
              <PageView key={`${page.kind}:${page.id}`} page={page} zoom={zoom} pageCount={loaded.pages.length}>
                <AnnotationLayer
                  pageId={page.id}
                  pageHeight={(PAGE_WIDTH * page.height) / page.width}
                  zoom={zoom}
                  creatingShape={creating?.pageId === page.id ? creating.shape : null}
                  isVideo={page.kind === "video"}
                />
              </PageView>
            ))}
          </div>
        </div>
      ) : (
        !loading && <EmptyState />
      )}
      {loading && <div className="loading">{t("opening")}</div>}
    </div>
  );
}
