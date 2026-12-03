import type { UpdateInfo } from "./desktop";
import { create } from "zustand";
import type { Annotation, AnnotationKind } from "@shibamark/annotate";
import { type Language, type MessageKey, detectLanguage, translate } from "@shibamark/i18n";
import type { DocumentSummary, ShareLink } from "@shibamark/library";
import type { LoadedDocument } from "@shibamark/viewer";

/** Width of a page on the canvas at 100% zoom, in CSS pixels. */
export const PAGE_WIDTH = 880;
export const PAGE_GAP = 40;
export const MIN_ZOOM = 0.2;
export const MAX_ZOOM = 4;
const HISTORY_LIMIT = 100;

export type Tool = "view" | "annotate";
export type ThemeChoice = "system" | "light" | "dark";
export type KindFilter = "all" | AnnotationKind;
export type PageLayout = "scroll" | "single";

export interface ViewRequest {
  type: "fit" | "focus-annotation" | "focus-page";
  id?: string;
  nonce: number;
}

export interface OpenProgress {
  stage: "connecting" | "downloading" | "parsing";
  ratio: number | null;
  loadedBytes?: number;
  totalBytes?: number;
  donePages?: number;
  totalPages?: number;
}

export interface AppState {
  ready: boolean;
  documents: DocumentSummary[];
  currentKey: string | null;
  currentName: string;
  loaded: LoadedDocument | null;
  loading: boolean;
  openProgress: OpenProgress | null;
  annotations: Annotation[];
  history: Annotation[][];
  /** A new annotation being written; not part of `annotations` until submitted. */
  draft: Annotation | null;
  /** PDF text auto-extracted from the active draft rectangle, if any. */
  draftExtractedText: string | null;
  editingId: string | null;
  selectedId: string | null;
  hoverId: string | null;
  tool: Tool;
  pageLayout: PageLayout;
  activePageIndex: number;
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
  /** Live state of the video page's player; null when no video is open. */
  playback: Playback | null;
  /** Audio peaks (0–1) for the waveform under the video timeline. */
  waveform: number[] | null;
  timelineZoom: number;
  magnifier: boolean;
  magnifierScale: number;
  /** Where the magnifier lens is showing, or null when hidden. */
  lens: { x: number; y: number; pageId: string } | null;
  railCollapsed: boolean;
  panelCollapsed: boolean;
  railWidth: number;
  panelWidth: number;
  /** "client" when opened from a share link (/s/:id). */
  mode: "designer" | "client";
  /** Set in client mode once the access code was accepted. */
  client: { shareId: string; name: string; inviter: string } | null;
  /** Why a client was sent back to the access-code page, if they were. */
  gateNotice: "revoked" | null;
  /** This build's version; the desktop app replaces it with the installed one. */
  appVersion: string;
  /** A newer release found by the desktop app's update check. */
  update: UpdateInfo | null;
  updateOpen: boolean;
  /** The open document's share, in designer mode. */
  currentShare: ShareLink | null;
  shareStatus: "idle" | "syncing" | "ok" | "offline" | "gone";
  shareOpen: boolean;
}

export interface Playback {
  time: number;
  duration: number;
  paused: boolean;
  rate: number;
  volume: number;
  muted: boolean;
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
export const PREF_DESIGNER_NAME = "pointking2.designerName";
export const PREF_LAST_DOCUMENT = "pointking2.lastDocument";
export const PREF_ONBOARDED = "pointking2.onboardedAt";
export const PREF_MAGNIFIER_SCALE = "pointking2.magnifierScale";
export const PREF_LAYOUT = "pointking2.layout";
export const PREF_PAGE_LAYOUT = "pointking2.pageLayout";
export const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
export const MOD_KEY = IS_MAC ? "⌘" : "Ctrl";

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

// Read while the store is created below, so they must come first.
export const RAIL_WIDTH = { min: 200, max: 420, initial: 260 };
export const PANEL_WIDTH = { min: 260, max: 520, initial: 340 };

export const useApp = create<AppState>(() => ({
  ready: false,
  documents: [],
  currentKey: null,
  currentName: "",
  loaded: null,
  loading: false,
  openProgress: null,
  annotations: [],
  history: [],
  draft: null,
  draftExtractedText: null,
  editingId: null,
  selectedId: null,
  hoverId: null,
  tool: "annotate",
  pageLayout: storage.get(PREF_PAGE_LAYOUT) === "single" ? "single" : "scroll",
  activePageIndex: 0,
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
  playback: null,
  waveform: null,
  timelineZoom: 1,
  magnifier: false,
  magnifierScale: clampScale(Number(storage.get(PREF_MAGNIFIER_SCALE)) || 2),
  lens: null,
  ...initialLayout(),
  mode: "designer",
  client: null,
  gateNotice: null,
  appVersion: typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "",
  update: null,
  updateOpen: false,
  currentShare: null,
  shareStatus: "idle",
  shareOpen: false,
}));

function clampScale(value: number): number {
  return Math.min(4, Math.max(1, Math.round(value)));
}

export function setMagnifierScale(value: number): void {
  const scale = clampScale(value);
  storage.set(PREF_MAGNIFIER_SCALE, String(scale));
  useApp.setState({ magnifierScale: scale });
}

interface Layout {
  railCollapsed: boolean;
  panelCollapsed: boolean;
  railWidth: number;
  panelWidth: number;
}


function initialLayout(): Layout {
  const fallback: Layout = {
    railCollapsed: false,
    panelCollapsed: false,
    railWidth: RAIL_WIDTH.initial,
    panelWidth: PANEL_WIDTH.initial,
  };
  try {
    const saved = JSON.parse(storage.get(PREF_LAYOUT) ?? "{}") as Partial<Layout>;
    return {
      railCollapsed: saved.railCollapsed === true,
      panelCollapsed: saved.panelCollapsed === true,
      railWidth: clampWidth(saved.railWidth, RAIL_WIDTH),
      panelWidth: clampWidth(saved.panelWidth, PANEL_WIDTH),
    };
  } catch {
    return fallback;
  }
}

function clampWidth(value: unknown, range: { min: number; max: number; initial: number }): number {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.min(range.max, Math.max(range.min, number)) : range.initial;
}

export function setLayout(patch: Partial<Layout>): void {
  useApp.setState(patch);
  const { railCollapsed, panelCollapsed, railWidth, panelWidth } = useApp.getState();
  storage.set(PREF_LAYOUT, JSON.stringify({ railCollapsed, panelCollapsed, railWidth, panelWidth }));
}

export function setPageLayout(layout: PageLayout): void {
  storage.set(PREF_PAGE_LAYOUT, layout);
  useApp.setState({ pageLayout: layout });
  requestView("fit");
}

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
