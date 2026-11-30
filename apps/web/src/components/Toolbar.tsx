import { MapPin, Maximize, Minus, MousePointer2, Plus, Undo2 } from "lucide-react";
import { cx } from "@pointking/ui";
import { undo } from "../actions";
import { requestView, useApp, useT } from "../store";
import { zoomByStep } from "./Workspace";

/** Floating tool dock at the bottom of the canvas. */
export function Toolbar() {
  const t = useT();
  const tool = useApp((state) => state.tool);
  const zoom = useApp((state) => state.zoom);
  const canUndo = useApp((state) => state.history.length > 0);
  const hasDocument = useApp((state) => state.loaded !== null);
  if (!hasDocument) return null;

  return (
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
      <span className="dock-sep" aria-hidden="true" />
      <button type="button" className="icon-btn" title={t("zoomOut")} aria-label={t("zoomOut")} onClick={() => zoomByStep(-1)}>
        <Minus size={15} />
      </button>
      <span className="dock-zoom" aria-live="polite">
        {Math.round(zoom * 100)}%
      </span>
      <button type="button" className="icon-btn" title={t("zoomIn")} aria-label={t("zoomIn")} onClick={() => zoomByStep(1)}>
        <Plus size={15} />
      </button>
      <button type="button" className="icon-btn" title={`${t("fitView")} (⌘0)`} aria-label={t("fitView")} onClick={() => requestView("fit")}>
        <Maximize size={14} />
      </button>
      <span className="dock-sep" aria-hidden="true" />
      <button type="button" className="icon-btn" title={`${t("undo")} (⌘Z)`} aria-label={t("undo")} disabled={!canUndo} onClick={undo}>
        <Undo2 size={15} />
      </button>
    </div>
  );
}
