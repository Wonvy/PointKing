import { type CSSProperties, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Copy } from "lucide-react";
import {
  type AnnotationKind,
  type AnnotationShape,
  DRAG_THRESHOLD,
  MIN_RECT_SIZE,
  type RectShape,
  anchorPoint,
  clampPercent,
  distance,
  rectFromPoints,
  toPagePoint,
} from "@shibamark/annotate";
import { KIND_COLOR_VAR, cx } from "@shibamark/ui";
import { type PageSource, extractPdfTextInRect, normalizeSelectedText } from "@shibamark/viewer";
import { beginDraft, cancelEditor, clampZoom, setDraftExtractedText, setView, stepPage } from "../actions";
import { lensHide, lensHold, lensMove } from "../lens";
import { player } from "../video";
import { editorState } from "../editorState";
import { MOD_KEY, PAGE_GAP, PAGE_WIDTH, showToast, t, useApp, useT } from "../store";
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

let usedWheelZoom = false;
let zoomHintShown = false;

/** Zooms around the centre of the canvas (toolbar buttons and keyboard). */
export function zoomByStep(direction: 1 | -1, fromToolbar = false): void {
  if (!viewportElement) return;
  const { zoom } = useApp.getState();
  zoomAround(viewportElement.clientWidth / 2, viewportElement.clientHeight / 2, zoom * (direction > 0 ? 1.25 : 0.8));
  if (fromToolbar && !usedWheelZoom && !zoomHintShown) {
    zoomHintShown = true;
    showToast(t("zoomWheelToast", { mod: MOD_KEY }));
  }
}

function zoomAround(viewX: number, viewY: number, nextZoom: number): void {
  const { zoom, pan } = useApp.getState();
  const target = clampZoom(nextZoom);
  const ratio = target / zoom;
  setView(target, { x: viewX - (viewX - pan.x) * ratio, y: viewY - (viewY - pan.y) * ratio });
}

export function Workspace() {
  const tr = useT();
  const loaded = useApp((state) => state.loaded);
  const loading = useApp((state) => state.loading);
  const zoom = useApp((state) => state.zoom);
  const pan = useApp((state) => state.pan);
  const tool = useApp((state) => state.tool);
  const pageLayout = useApp((state) => state.pageLayout);
  const activePageIndex = useApp((state) => state.activePageIndex);
  const viewRequest = useApp((state) => state.viewRequest);
  const viewportRef = useRef<HTMLDivElement>(null);
  const columnRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const spaceDown = useRef(false);
  const lastWheelFlipRef = useRef(0);
  const [creating, setCreating] = useState<{ pageId: string; shape: AnnotationShape } | null>(null);
  const [panning, setPanning] = useState(false);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [textLayersMounted, setTextLayersMounted] = useState(tool === "view");
  const [textSelection, setTextSelection] = useState<{ pageId: string; text: string; shape: RectShape } | null>(null);
  const pendingToggle = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (tool === "view") setTextLayersMounted(true);
    else setTextSelection(null);
  }, [tool]);

  useEffect(() => {
    setTextSelection(null);
  }, [loaded]);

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
          setTextSelection(null);
        }
      }
      if (event.key === "Escape") {
        setTextSelection(null);
        window.getSelection()?.removeAllRanges();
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

  // Ctrl/⌘ + wheel (and trackpad pinch) zooms at the pointer; plain wheel pans (or turns pages in flip view).
  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      if ((event.target as HTMLElement).closest(".editor textarea")) return;
      event.preventDefault();
      setTextSelection(null);
      const { zoom: currentZoom, pan: currentPan, pageLayout: layout, activePageIndex: pageIdx, loaded: doc } = useApp.getState();
      const unit = event.deltaMode === 1 ? 16 : 1;
      if (event.ctrlKey || event.metaKey) {
        usedWheelZoom = true;
        const rect = element.getBoundingClientRect();
        const delta = Math.max(-60, Math.min(60, event.deltaY * unit));
        zoomAround(event.clientX - rect.left, event.clientY - rect.top, currentZoom * Math.exp(-delta * 0.006));
        return;
      }
      if (layout === "single" && doc && doc.pages.length > 1) {
        const active = doc.pages[Math.min(pageIdx, doc.pages.length - 1)];
        const renderedHeight = active ? ((PAGE_WIDTH * active.height) / active.width) * currentZoom : 0;
        if (renderedHeight <= element.clientHeight - 40 && Math.abs(event.deltaY) >= Math.abs(event.deltaX) && Math.abs(event.deltaY * unit) >= 12) {
          const now = Date.now();
          if (now - lastWheelFlipRef.current >= 300) {
            lastWheelFlipRef.current = now;
            stepPage(event.deltaY > 0 ? 1 : -1);
          }
          return;
        }
      }
      setView(currentZoom, { x: currentPan.x - event.deltaX * unit, y: currentPan.y - event.deltaY * unit });
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, []);

  const fit = useCallback(() => {
    const element = viewportRef.current;
    const { loaded: doc, pageLayout: layout, activePageIndex: pageIdx } = useApp.getState();
    const pages = doc?.pages;
    if (!element || !pages || pages.length === 0) return;
    const isSingle = pages.length === 1 || layout === "single";
    const targetPage = isSingle ? (pages[Math.min(pageIdx, pages.length - 1)] ?? pages[0]!) : pages[0]!;
    const width = element.clientWidth;
    const height = element.clientHeight;
    const targetHeight = (PAGE_WIDTH * targetPage.height) / targetPage.width;
    const hMargin = isSingle && pages.length > 1 ? 148 : 96;
    let nextZoom = (width - hMargin) / PAGE_WIDTH;
    if (isSingle) nextZoom = Math.min(nextZoom, (height - 112) / targetHeight);
    nextZoom = clampZoom(Math.min(nextZoom, 1.5));
    setView(nextZoom, {
      x: (width - PAGE_WIDTH * nextZoom) / 2,
      y: isSingle ? Math.max(24, (height - targetHeight * nextZoom - 32) / 2) : 48,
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
      const state = useApp.getState();
      if (Math.abs(element.clientWidth - lastWidth) > 40 && (state.loaded?.pages.length === 1 || state.pageLayout === "single")) fit();
      lastWidth = element.clientWidth;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [fit]);

  // Keep activePageIndex synced to the page closest to the viewport centre in scroll mode.
  useEffect(() => {
    if (pageLayout !== "scroll" || !loaded || loaded.pages.length <= 1) return;
    const element = viewportRef.current;
    const column = columnRef.current;
    if (!element || !column) return;
    const pages = column.querySelectorAll<HTMLElement>("[data-page-id]");
    if (pages.length === 0) return;
    const center = element.clientHeight / 2;
    let closest = 0;
    let bestDist = Infinity;
    pages.forEach((page, index) => {
      const pageCenter = (page.offsetTop + page.offsetHeight / 2) * zoom + pan.y;
      const dist = Math.abs(pageCenter - center);
      if (dist < bestDist) {
        bestDist = dist;
        closest = index;
      }
    });
    if (closest !== useApp.getState().activePageIndex) {
      useApp.setState({ activePageIndex: closest });
    }
  }, [pan.y, zoom, pageLayout, loaded]);

  const readTextSelection = useCallback(() => {
    if (useApp.getState().tool !== "view" || spaceDown.current) {
      setTextSelection(null);
      return;
    }
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      setTextSelection(null);
      return;
    }
    const range = sel.getRangeAt(0);
    const container = range.commonAncestorContainer;
    const element = container instanceof Element ? container : container.parentElement;
    const layer = element?.closest(".pdf-text-layer");
    const viewport = viewportRef.current;
    if (!layer || !viewport || !viewport.contains(layer)) {
      setTextSelection(null);
      return;
    }
    const pageEl = layer.closest<HTMLElement>("[data-page-id]");
    const pageId = pageEl?.dataset.pageId;
    if (!pageEl || !pageId) {
      setTextSelection(null);
      return;
    }
    const text = normalizeSelectedText(sel.toString());
    if (!text) {
      setTextSelection(null);
      return;
    }
    const pageRect = pageEl.getBoundingClientRect();
    if (pageRect.width <= 0 || pageRect.height <= 0) return;
    const rects = [...range.getClientRects()].filter((rect) => rect.width > 0.5 && rect.height > 0.5);
    if (rects.length === 0) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const rect of rects) {
      minX = Math.min(minX, rect.left);
      minY = Math.min(minY, rect.top);
      maxX = Math.max(maxX, rect.right);
      maxY = Math.max(maxY, rect.bottom);
    }
    const padX = Math.min(4, pageRect.width * 0.005);
    const padY = Math.min(3, pageRect.height * 0.004);
    const left = clampPercent(((minX - padX - pageRect.left) / pageRect.width) * 100);
    const top = clampPercent(((minY - padY - pageRect.top) / pageRect.height) * 100);
    const right = clampPercent(((maxX + padX - pageRect.left) / pageRect.width) * 100);
    const bottom = clampPercent(((maxY + padY - pageRect.top) / pageRect.height) * 100);
    setTextSelection({
      pageId,
      text,
      shape: {
        type: "rect",
        x: left,
        y: top,
        width: Math.max(MIN_RECT_SIZE, right - left),
        height: Math.max(MIN_RECT_SIZE, bottom - top),
      },
    });
  }, []);

  useEffect(() => {
    if (tool !== "view") return;
    let timer: number | undefined;
    const onMouseUp = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(readTextSelection, 0);
    };
    const onSelectionChange = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) setTextSelection(null);
    };
    window.addEventListener("mouseup", onMouseUp);
    document.addEventListener("selectionchange", onSelectionChange);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("selectionchange", onSelectionChange);
    };
  }, [tool, readTextSelection]);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.button !== 1) return;
    const target = event.target as HTMLElement;
    if (target.closest(".anno-ui, .editor, .page-tools, .text-menu, .page-nav")) return;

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

    setTextSelection(null);
    if (event.button === 0 && !spaceDown.current && state.tool === "view" && target.closest(".pdf-text-layer span")) {
      // Let the browser perform native text selection on selectable PDF text in View mode.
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
      const draft = beginDraft(current.pageId, shape);
      const page = useApp.getState().loaded?.pages.find((item) => item.id === current.pageId);
      if (page?.kind === "pdf") {
        void extractPdfTextInRect(page.page, shape)
          .then((text) => {
            if (text) setDraftExtractedText(draft.id, text);
          })
          .catch(() => {});
      }
    } else {
      beginDraft(current.pageId, { type: "point", x: current.start.x, y: current.start.y });
    }
  };

  const onDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = elementAt(event.clientX, event.clientY);
    if (!target || target.closest(".anno-ui, .editor, .page-tools, .dock, .canvas-hint, .text-menu, .page-nav, .pdf-text-layer span")) return;
    const page = target.closest<HTMLElement>("[data-page-id]");
    if (!page) return;
    const isVideo = page.dataset.media === "video";
    if (useApp.getState().tool !== "view" && !isVideo) return;
    cancelToggle();
    const point = toPagePoint(event.clientX, event.clientY, page.getBoundingClientRect());
    beginDraft(page.dataset.pageId ?? "1", { type: "point", x: point.x, y: point.y });
  };

  const createFromSelection = (kind: AnnotationKind) => {
    if (!textSelection) return;
    const { pageId, text, shape } = textSelection;
    window.getSelection()?.removeAllRanges();
    setTextSelection(null);
    if (kind === "edit") {
      beginDraft(pageId, shape, { kind: "edit", edit: { from: text, to: "" } });
    } else {
      beginDraft(pageId, shape, { kind, extractedText: text });
    }
  };

  const copySelection = async () => {
    if (!textSelection) return;
    const { text } = textSelection;
    window.getSelection()?.removeAllRanges();
    setTextSelection(null);
    try {
      await navigator.clipboard.writeText(text);
      showToast(tr("textCopied"));
    } catch {
      showToast(text);
    }
  };

  const pageCount = loaded?.pages.length ?? 0;
  const safePageIndex = pageCount > 0 ? Math.min(activePageIndex, pageCount - 1) : 0;
  const singleMode = pageLayout === "single" && pageCount > 1;
  const visiblePages = loaded ? (singleMode ? [loaded.pages[safePageIndex]!] : loaded.pages) : [];

  const cursor = panning ? "is-panning" : spaceHeld || tool === "view" ? "is-hand" : "is-annotating";

  return (
    <div
      ref={viewportRef}
      className={cx("viewport", cursor, spaceHeld && "is-space")}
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
            {visiblePages.map((page: PageSource) => (
              <PageView
                key={`${page.kind}:${page.id}`}
                page={page}
                zoom={zoom}
                pageCount={loaded.pages.length}
                mountTextLayer={textLayersMounted}
              >
                <AnnotationLayer
                  pageId={page.id}
                  pageHeight={(PAGE_WIDTH * page.height) / page.width}
                  zoom={zoom}
                  creatingShape={creating?.pageId === page.id ? creating.shape : null}
                  isVideo={page.kind === "video"}
                />
                {textSelection?.pageId === page.id && (
                  <div
                    className={cx("text-menu", textSelection.shape.y < 10 && "is-below")}
                    style={{
                      left: `${textSelection.shape.x + textSelection.shape.width / 2}%`,
                      top: `${textSelection.shape.y < 10 ? textSelection.shape.y + textSelection.shape.height : textSelection.shape.y}%`,
                    }}
                    onPointerDown={(event) => {
                      event.stopPropagation();
                      event.preventDefault();
                    }}
                  >
                    {(["edit", "suggest", "delete"] as const).map((kind) => (
                      <button
                        key={kind}
                        type="button"
                        className="text-menu-btn"
                        style={{ ["--c" as string]: KIND_COLOR_VAR[kind] } as CSSProperties}
                        onClick={() => createFromSelection(kind)}
                      >
                        <i />
                        {tr(`kind.${kind}`)}
                      </button>
                    ))}
                    <span className="text-menu-sep" aria-hidden="true" />
                    <button type="button" className="text-menu-btn" onClick={() => void copySelection()}>
                      <Copy size={12} />
                      {tr("copyText")}
                    </button>
                  </div>
                )}
              </PageView>
            ))}
          </div>
        </div>
      ) : (
        !loading && <EmptyState />
      )}
      {singleMode && (
        <>
          <button
            type="button"
            className="page-nav is-prev"
            disabled={safePageIndex <= 0}
            title={`${tr("prevPage")} (←)`}
            aria-label={tr("prevPage")}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => stepPage(-1)}
          >
            <ChevronLeft size={20} />
          </button>
          <button
            type="button"
            className="page-nav is-next"
            disabled={safePageIndex >= pageCount - 1}
            title={`${tr("nextPage")} (→)`}
            aria-label={tr("nextPage")}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => stepPage(1)}
          >
            <ChevronRight size={20} />
          </button>
        </>
      )}
      {loading && <div className="loading">{t("opening")}</div>}
    </div>
  );
}
