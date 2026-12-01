import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@pointking/ui/tokens.css";
import "./styles.css";
import { App } from "./App";
import { initLocalSharing, shareIdFromLocation, watchDesignerShare } from "./share";
import { useApp } from "./store";
import { initUpdates } from "./updates";

const shareId = shareIdFromLocation();
if (shareId) useApp.setState({ mode: "client", ready: true });
else {
  watchDesignerShare();
  initLocalSharing();
  initUpdates();
}

if (import.meta.env.DEV) {
  // Dev-only hooks so automated checks (and scripts/screenshots.mjs) can drive
  // the app with the very module instances it uses; a plain import() from the
  // page can load a second copy after a hot update.
  void Promise.all([import("./actions"), import("./store"), import("./share"), import("./video"), import("./updates")]).then(
    ([actions, store, share, video, updates]) =>
      Object.assign(window, { __pointking: actions, __pointkingDev: { actions, store, share, video, updates } }),
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

createRoot(root).render(
  <StrictMode>
    <App shareId={shareId} />
  </StrictMode>,
);
