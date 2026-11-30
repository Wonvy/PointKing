import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@pointking/ui/tokens.css";
import "./styles.css";
import { App } from "./App";
import { shareIdFromLocation, watchDesignerShare } from "./share";
import { useApp } from "./store";

const shareId = shareIdFromLocation();
if (shareId) useApp.setState({ mode: "client", ready: true });
else watchDesignerShare();

if (import.meta.env.DEV) {
  // Dev-only hook so automated checks can open files without a file dialog.
  void import("./actions").then((actions) => Object.assign(window, { __pointking: actions }));
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

createRoot(root).render(
  <StrictMode>
    <App shareId={shareId} />
  </StrictMode>,
);
