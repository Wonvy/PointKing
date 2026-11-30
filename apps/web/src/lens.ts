/**
 * Magnifier lens control. With the magnifier switched on (Z), the lens shows
 * right away while you drag out or adjust an annotation, and after a short
 * hold otherwise, as in the legacy app.
 */
import { useApp } from "./store";

const HOLD_DELAY = 260;
let holdTimer: number | undefined;
let pending: { x: number; y: number; pageId: string } | null = null;

export function lensHold(x: number, y: number, pageId: string): void {
  if (!useApp.getState().magnifier) return;
  window.clearTimeout(holdTimer);
  pending = { x, y, pageId };
  holdTimer = window.setTimeout(() => {
    if (pending) useApp.setState({ lens: pending });
  }, HOLD_DELAY);
}

/** Follows the pointer; `show` opens the lens immediately (during drags). */
export function lensMove(x: number, y: number, pageId: string, show = false): void {
  if (!useApp.getState().magnifier) return;
  pending = { x, y, pageId };
  if (show || useApp.getState().lens) {
    window.clearTimeout(holdTimer);
    useApp.setState({ lens: pending });
  }
}

export function lensHide(): void {
  window.clearTimeout(holdTimer);
  pending = null;
  if (useApp.getState().lens) useApp.setState({ lens: null });
}
