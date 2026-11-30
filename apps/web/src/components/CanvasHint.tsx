import { MousePointerClick, X } from "lucide-react";
import { useApp, useT } from "../store";

/**
 * Shown until the first annotation exists, so nobody is left staring at a
 * design without knowing what to do.
 */
export function CanvasHint() {
  const t = useT();
  const visible = useApp(
    (state) =>
      state.loaded !== null &&
      !state.loading &&
      state.annotations.length === 0 &&
      state.draft === null &&
      !state.tour.open &&
      !state.hintDismissed,
  );
  const tool = useApp((state) => state.tool);
  const isVideo = useApp((state) => state.loaded?.pages.some((page) => page.kind === "video") ?? false);
  if (!visible) return null;

  return (
    <div className="canvas-hint" role="status">
      <span className="hint-icon" aria-hidden="true">
        <MousePointerClick size={16} />
      </span>
      {tool === "view" && !isVideo ? (
        <>
          <span>{t("hintView")}</span>
          <button type="button" className="btn primary sm" onClick={() => useApp.setState({ tool: "annotate" })}>
            {t("hintSwitch")} <kbd>T</kbd>
          </button>
        </>
      ) : (
        <span>{isVideo ? t("hintVideo") : t("hintAnnotate")}</span>
      )}
      <button
        type="button"
        className="icon-btn"
        title={t("hintDismiss")}
        aria-label={t("hintDismiss")}
        onClick={() => useApp.setState({ hintDismissed: true })}
      >
        <X size={14} />
      </button>
    </div>
  );
}
