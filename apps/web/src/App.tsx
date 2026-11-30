import { useEffect, useState } from "react";
import { deleteAnnotation, initApp, openFiles, pasteImage, undo } from "./actions";
import { AnnotationPanel } from "./components/AnnotationPanel";
import { CanvasHint } from "./components/CanvasHint";
import { Header } from "./components/Header";
import { Onboarding } from "./components/Onboarding";
import { Rail } from "./components/Rail";
import { Toolbar } from "./components/Toolbar";
import { Workspace, zoomByStep } from "./components/Workspace";
import { requestView, useApp, useT } from "./store";

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
}

export function App() {
  const t = useT();
  const theme = useApp((state) => state.theme);
  const language = useApp((state) => state.language);
  const toast = useApp((state) => state.toast);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    void initApp();
  }, []);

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
      } else if (event.key === "Escape") {
        useApp.setState({ selectedId: null });
      } else if ((event.key === "Delete" || event.key === "Backspace") && state.selectedId && !state.editingId) {
        event.preventDefault();
        deleteAnnotation(state.selectedId);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Paste an image anywhere outside a text field: append it as a page.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (isTyping(event.target)) return;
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
    const hasFiles = (event: DragEvent) => [...(event.dataTransfer?.types ?? [])].includes("Files");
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
      if (files.length) void openFiles(files);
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

  return (
    <div className="app">
      <Header />
      <div className="body">
        <Rail />
        <main className="main">
          <Workspace />
          <CanvasHint />
          <Toolbar />
        </main>
        <AnnotationPanel />
      </div>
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
