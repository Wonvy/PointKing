import { BookOpen, ChevronLeft, ChevronRight, GalleryVertical, MapPin, Maximize, Minus, MousePointer2, Plus, Search, Undo2 } from "lucide-react";
import { cx } from "@pointking/ui";
import { stepPage, undo } from "../actions";
import { MOD_KEY, requestView, setPageLayout, showToast, t, useApp, useT } from "../store";
import { zoomByStep } from "./Workspace";

/** Floating tool dock at the bottom of the canvas. */
export function Toolbar() {
  const t = useT();
  const language = useApp((state) => state.language);
  const tool = useApp((state) => state.tool);
  const zoom = useApp((state) => state.zoom);
  const canUndo = useApp((state) => state.history.length > 0);
  const hasDocument = useApp((state) => state.loaded !== null);
  const pageCount = useApp((state) => state.loaded?.pages.length ?? 0);
  const pageLayout = useApp((state) => state.pageLayout);
  const activePageIndex = useApp((state) => state.activePageIndex);
  const magnifier = useApp((state) => state.magnifier);
  const scale = useApp((state) => state.magnifierScale);
  if (!hasDocument) return null;

  const safePageIndex = pageCount > 0 ? Math.min(activePageIndex, pageCount - 1) : 0;
  const wheelHint = t("zoomWheelHint", { mod: MOD_KEY });

  return (
    <>
      <div className="canvas-shortcuts" aria-hidden="true">
        <span>
          <kbd>{MOD_KEY}</kbd> + {language === "zh" ? "滚轮" : "Scroll"} {t("shortcutZoom")}
        </span>
        <span>
          <kbd>{t("shortcutSpace")}</kbd> {t("shortcutPan")}
        </span>
        {pageCount > 1 && pageLayout === "single" && (
          <span>
            <kbd>←</kbd>
            <kbd>→</kbd> {t("shortcutFlip")}
          </span>
        )}
      </div>
      <div className="dock" role="toolbar" aria-label="tools">
        <div className="dock-tools" data-tour="tools">
          <button
            type="button"
            className={cx("dock-tool", tool === "view" && "is-on")}
            aria-pressed={tool === "view"}
            title={`${t("toolView")} (V)`}
            onClick={() => useApp.setState({ tool: "view" })}
          >
            <MousePointer2 size={15} />
            <span>{t("toolView")}</span>
            <kbd>V</kbd>
          </button>
          <button
            type="button"
            className={cx("dock-tool", "annotate", tool === "annotate" && "is-on")}
            aria-pressed={tool === "annotate"}
            title={`${t("toolAnnotate")} (T)`}
            onClick={() => useApp.setState({ tool: "annotate" })}
          >
            <MapPin size={15} />
            <span>{t("toolAnnotate")}</span>
            <kbd>T</kbd>
          </button>
        </div>
        <button
          type="button"
          className={cx("icon-btn", "dock-magnifier", magnifier && "is-on")}
          title={`${t("magnifier")} (Z)`}
          aria-label={t("magnifier")}
          aria-pressed={magnifier}
          onClick={() => toggleMagnifier()}
        >
          <Search size={15} />
          {magnifier && <em>{scale}x</em>}
        </button>
        <span className="dock-sep" aria-hidden="true" />
        <button type="button" className="icon-btn" title={`${t("zoomOut")} · ${wheelHint}`} aria-label={t("zoomOut")} onClick={() => zoomByStep(-1, true)}>
          <Minus size={15} />
        </button>
        <span className="dock-zoom" title={wheelHint} aria-live="polite">
          {Math.round(zoom * 100)}%
        </span>
        <button type="button" className="icon-btn" title={`${t("zoomIn")} · ${wheelHint}`} aria-label={t("zoomIn")} onClick={() => zoomByStep(1, true)}>
          <Plus size={15} />
        </button>
        <button type="button" className="icon-btn" title={`${t("fitView")} (${MOD_KEY}0)`} aria-label={t("fitView")} onClick={() => requestView("fit")}>
          <Maximize size={14} />
        </button>
        {pageCount > 1 && (
          <>
            <span className="dock-sep" aria-hidden="true" />
            <div className="dock-layout" role="radiogroup" aria-label={t("layoutScrollTitle")}>
              <button
                type="button"
                role="radio"
                aria-checked={pageLayout === "scroll"}
                className={cx(pageLayout === "scroll" && "is-on")}
                title={t("layoutScrollTitle")}
                onClick={() => setPageLayout("scroll")}
              >
                <GalleryVertical size={14} />
                <span>{t("layoutScroll")}</span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={pageLayout === "single"}
                className={cx(pageLayout === "single" && "is-on")}
                title={t("layoutSingleTitle")}
                onClick={() => setPageLayout("single")}
              >
                <BookOpen size={14} />
                <span>{t("layoutSingle")}</span>
              </button>
            </div>
            <div className="dock-pager">
              <button
                type="button"
                className="icon-btn"
                disabled={safePageIndex <= 0}
                title={`${t("prevPage")} (←)`}
                aria-label={t("prevPage")}
                onClick={() => stepPage(-1)}
              >
                <ChevronLeft size={15} />
              </button>
              <span className="dock-page" aria-live="polite" title={t("pageCounter", { n: safePageIndex + 1, total: pageCount })}>
                {safePageIndex + 1} / {pageCount}
              </span>
              <button
                type="button"
                className="icon-btn"
                disabled={safePageIndex >= pageCount - 1}
                title={`${t("nextPage")} (→)`}
                aria-label={t("nextPage")}
                onClick={() => stepPage(1)}
              >
                <ChevronRight size={15} />
              </button>
            </div>
          </>
        )}
        <span className="dock-sep" aria-hidden="true" />
        <button type="button" className="icon-btn" title={`${t("undo")} (${MOD_KEY}Z)`} aria-label={t("undo")} disabled={!canUndo} onClick={undo}>
          <Undo2 size={15} />
        </button>
      </div>
    </>
  );
}

export function toggleMagnifier(): void {
  const next = !useApp.getState().magnifier;
  useApp.setState({ magnifier: next, lens: null });
  showToast(next ? t("magnifierOn") : t("magnifierOff"));
}
