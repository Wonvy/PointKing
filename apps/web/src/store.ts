import { create } from "zustand";
import type { Annotation, AnnotationKind } from "@pointking/annotate";
import { type Language, type MessageKey, detectLanguage, translate } from "@pointking/i18n";
import type { DocumentSummary } from "@pointking/library";
import type { LoadedDocument } from "@pointking/viewer";

/** Width of a page on the canvas at 100% zoom, in CSS pixels. */
export const PAGE_WIDTH = 880;
export const PAGE_GAP = 40;
export const MIN_ZOOM = 0.2;
export const MAX_ZOOM = 4;
const HISTORY_LIMIT = 100;

export type Tool = "view" | "annotate";
export type ThemeChoice = "system" | "light" | "dark";
export type KindFilter = "all" | AnnotationKind;

export interface ViewRequest {
  type: "fit" | "focus-annotation" | "focus-page";
  id?: string;
  nonce: number;
}

export interface AppState {
  ready: boolean;
  documents: DocumentSummary[];
  currentKey: string | null;
  currentName: string;
  loaded: LoadedDocument | null;
  loading: boolean;
  annotations: Annotation[];
  history: Annotation[][];
  /** A new annotation being written; not part of `annotations` until submitted. */
  draft: Annotation | null;
  editingId: string | null;
  selectedId: string | null;
  hoverId: string | null;
  tool: Tool;
  zoom: number;
  pan: { x: number; y: number };
  viewRequest: ViewRequest | null;
  filter: KindFilter;
  query: string;
  language: Language;
  theme: ThemeChoice;
  toast: { text: string; nonce: number } | null;
  /** First-run walkthrough. */
  tour: { open: boolean; step: number };
  helpOpen: boolean;
  /** The canvas hint was closed for this session. */
  hintDismissed: boolean;
}

const storage = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Private mode or full storage: preferences just won't stick.
    }
  },
};

export const PREF_LANGUAGE = "pointking2.language";
export const PREF_THEME = "pointking2.theme";
export const PREF_LAST_DOCUMENT = "pointking2.lastDocument";
export const PREF_ONBOARDED = "pointking2.onboardedAt";

export function startTour(): void {
  useApp.setState({ tour: { open: true, step: 0 }, helpOpen: false });
}

export function endTour(): void {
  useApp.setState({ tour: { open: false, step: 0 } });
  storage.set(PREF_ONBOARDED, String(Date.now()));
}

/** Opens the walkthrough once, the first time someone has a design in front of them. */
export function maybeStartTour(): void {
  if (storage.get(PREF_ONBOARDED) || useApp.getState().tour.open) return;
  window.setTimeout(startTour, 450);
}

function initialTheme(): ThemeChoice {
  const value = storage.get(PREF_THEME);
  return value === "light" || value === "dark" ? value : "system";
}

export const useApp = create<AppState>(() => ({
  ready: false,
  documents: [],
  currentKey: null,
  currentName: "",
  loaded: null,
  loading: false,
  annotations: [],
  history: [],
  draft: null,
  editingId: null,
  selectedId: null,
  hoverId: null,
  tool: "annotate",
  zoom: 1,
  pan: { x: 0, y: 0 },
  viewRequest: null,
  filter: "all",
  query: "",
  language: detectLanguage(storage.get(PREF_LANGUAGE)),
  theme: initialTheme(),
  toast: null,
  tour: { open: false, step: 0 },
  helpOpen: false,
  hintDismissed: false,
}));

export { storage as preferences };

export function t(key: MessageKey, vars?: Record<string, string | number>): string {
  return translate(useApp.getState().language, key, vars);
}

/** Re-renders the caller when the language changes. */
export function useT() {
  const language = useApp((state) => state.language);
  return (key: MessageKey, vars?: Record<string, string | number>) => translate(language, key, vars);
}

let nonce = 0;
export function nextNonce(): number {
  nonce += 1;
  return nonce;
}

export function showToast(text: string) {
  useApp.setState({ toast: { text, nonce: nextNonce() } });
}

export function requestView(type: ViewRequest["type"], id?: string) {
  useApp.setState({ viewRequest: id === undefined ? { type, nonce: nextNonce() } : { type, id, nonce: nextNonce() } });
}

/** Snapshot the current annotations so the next change can be undone. */
export function pushHistory(state: AppState): Annotation[][] {
  const history = [...state.history, state.annotations];
  return history.length > HISTORY_LIMIT ? history.slice(history.length - HISTORY_LIMIT) : history;
}
