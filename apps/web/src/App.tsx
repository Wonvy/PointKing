import { useEffect, useState } from "react";
import { appendImages, deleteAnnotation, initApp, openFiles, pasteImage, stepPage, undo } from "./actions";
import { AnnotationPanel } from "./components/AnnotationPanel";
import { CanvasHint } from "./components/CanvasHint";
import { Gate } from "./components/Gate";
import { Magnifier } from "./components/Magnifier";
import { ShareDialog } from "./components/ShareDialog";
import { UpdateDialog } from "./components/UpdateDialog";
import { PanelEdges } from "./components/PanelEdges";
import { Header } from "./components/Header";
import { Onboarding } from "./components/Onboarding";
import { Rail } from "./components/Rail";
import { Toolbar, toggleMagnifier } from "./components/Toolbar";
import { VideoBar } from "./components/VideoBar";
import { Workspace, zoomByStep } from "./components/Workspace";
import { requestView, useApp, useT } from "./store";

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
}

export function App({ shareId = null }: { shareId?: string | null }) {
  const t = useT();
  const isClient = shareId !== null;
  const entered = useApp((state) => state.client !== null);
  const shareOpen = useApp((state) => state.shareOpen);
  const updateOpen = useApp((state) => state.updateOpen);
  const theme = useApp((state) => state.theme);
  const language = useApp((state) => state.language);
  const toast = useApp((state) => state.toast);
  const hasVideo = useApp((state) => state.loaded?.pages.some((page) => page.kind === "video") ?? false);
  const railWidth = useApp((state) => (state.railCollapsed || state.mode === "client" ? 0 : state.railWidth));
  const panelWidth = useApp((state) => (state.panelCollapsed ? 0 : state.panelWidth));
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (isClient) useApp.setState({ mode: "client", ready: true });
    else void initApp();
  }, [isClient]);

  useEffect(() => {
    if (theme === "system") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = language === "zh" ? "zh-CN" : "en";
  }, [language]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => useApp.setState({ toast: null }), 2800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Keyboard shortcuts, mirroring the legacy app.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTyping(event.target)) return;
      const mod = event.metaKey || event.ctrlKey;
      const state = useApp.getState();
      if (state.tour.open) return;
      if (event.key === "?") {
        useApp.setState({ helpOpen: !state.helpOpen });
        return;
      }
      if (mod && event.key.toLowerCase() === "z" && !event.shiftKey) {
        event.preventDefault();
        undo();
      } else if (mod && (event.key === "=" || event.key === "+")) {
        event.preventDefault();
        zoomByStep(1);
      } else if (mod && event.key === "-") {
        event.preventDefault();
        zoomByStep(-1);
      } else if (mod && event.key === "0") {
        event.preventDefault();
        requestView("fit");
      } else if (mod) {
        return;
      } else if (event.key === "v" || event.key === "V") {
        useApp.setState({ tool: "view" });
      } else if (event.key === "t" || event.key === "T") {
        useApp.setState({ tool: "annotate" });
      } else if ((event.key === "z" || event.key === "Z") && !event.repeat) {
        toggleMagnifier();
      } else if (event.key === "Escape") {
        useApp.setState({ selectedId: null });
      } else if ((event.key === "Delete" || event.key === "Backspace") && state.selectedId && !state.editingId) {
        event.preventDefault();
        deleteAnnotation(state.selectedId);
      } else if ((event.key === "PageUp" || (event.key === "ArrowLeft" && !state.loaded?.pages.some((p) => p.kind === "video"))) && !state.editingId && (state.loaded?.pages.length ?? 0) > 1) {
        event.preventDefault();
        stepPage(-1);
      } else if ((event.key === "PageDown" || (event.key === "ArrowRight" && !state.loaded?.pages.some((p) => p.kind === "video"))) && !state.editingId && (state.loaded?.pages.length ?? 0) > 1) {
        event.preventDefault();
        stepPage(1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Paste an image anywhere outside a text field: append it as a page.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (isTyping(event.target) || useApp.getState().mode === "client") return;
      const file = [...(event.clipboardData?.files ?? [])].find((item) => item.type.startsWith("image/"));
      if (!file) return;
      event.preventDefault();
      void pasteImage(file);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

  // Drop files anywhere in the window.
  useEffect(() => {
    let depth = 0;
    const hasFiles = (event: DragEvent) =>
      useApp.getState().mode !== "client" && [...(event.dataTransfer?.types ?? [])].includes("Files");
    const onEnter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth += 1;
      setDragging(true);
    };
    const onLeave = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const onOver = (event: DragEvent) => {
      if (hasFiles(event)) event.preventDefault();
    };
    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setDragging(false);
      const files = [...(event.dataTransfer?.files ?? [])];
      if (!files.length) return;
      // Like the legacy app: images dropped on the canvas join the open document.
      const onCanvas = (event.target as HTMLElement | null)?.closest?.(".main") && useApp.getState().loaded;
      if (onCanvas) void appendImages(files);
      else void openFiles(files);
    };
    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("dragover", onOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  if (isClient && !entered) {
    return (
      <>
        <Gate shareId={shareId} />
        {toast && (
          <div key={toast.nonce} className="toast" role="status">
            {toast.text}
          </div>
        )}
      </>
    );
  }

  return (
    <div className="app">
      <Header />
      <div
        className="body"
        style={{ gridTemplateColumns: `${railWidth}px minmax(0, 1fr) ${panelWidth}px` }}
        data-rail={railWidth ? "open" : "closed"}
        data-panel={panelWidth ? "open" : "closed"}
      >
        {!isClient && <Rail />}
        <main className={hasVideo ? "main has-video" : "main"}>
          <Workspace />
          <CanvasHint />
          <Toolbar />
          {hasVideo && <VideoBar />}
          <PanelEdges />
        </main>
        <AnnotationPanel />
      </div>
      <Magnifier />
      {shareOpen && !isClient && <ShareDialog />}
      {updateOpen && !isClient && <UpdateDialog />}
      <Onboarding />
      {dragging && (
        <div className="drop-overlay" aria-hidden="true">
          <span>{t("dropRelease")}</span>
        </div>
      )}
      {toast && (
        <div key={toast.nonce} className="toast" role="status">
          {toast.text}
        </div>
      )}
    </div>
  );
}
