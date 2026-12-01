import {
  type Annotation,
  type AnnotationKind,
  type AnnotationShape,
  type TextEdit,
  createAnnotation,
  isCommittable,
  touch,
} from "@pointking/annotate";
import { Library, migrateLegacyData } from "@pointking/library";
import {
  UnsupportedFileError,
  audioPeaks,
  configurePdfWorker,
  createThumbnail,
  fileFamily,
  loadDocument,
} from "@pointking/viewer";
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { editorState } from "./editorState";
import {
  MAX_ZOOM,
  MIN_ZOOM,
  PREF_DESIGNER_NAME,
  PREF_LAST_DOCUMENT,
  maybeStartTour,
  preferences,
  pushHistory,
  requestView,
  showToast,
  t,
  useApp,
} from "./store";
import { adjacentAnnotation, isTimed, player } from "./video";

configurePdfWorker(pdfWorkerUrl);

let library: Library | null = null;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let openSequence = 0;

function lib(): Library {
  if (!library) throw new Error("Library is not ready");
  return library;
}

export async function initApp(): Promise<void> {
  library = await Library.open();
  try {
    const result = await migrateLegacyData(library);
    if (result.documents > 0) showToast(t("migrated", { n: result.documents }));
  } catch (error) {
    console.warn("Legacy migration failed", error);
  }
  await refreshDocuments();
  useApp.setState({ ready: true });
  const last = preferences.get(PREF_LAST_DOCUMENT);
  if (last && useApp.getState().documents.some((doc) => doc.key === last)) await openDocument(last);
}

export async function refreshDocuments(): Promise<void> {
  useApp.setState({ documents: await lib().listDocuments() });
}

/* ---------------- documents ---------------- */

export async function openFiles(files: readonly File[]): Promise<void> {
  let firstKey: string | null = null;
  for (const file of files) {
    const family = fileFamily(file.type, file.name);
    if (family === "unknown") {
      showToast(t("unsupported"));
      continue;
    }
    const { record } = await lib().addFile(file);
    firstKey ??= record.key;
  }
  if (firstKey) {
    await refreshDocuments();
    await openDocument(firstKey);
  }
}

export async function openDocument(key: string): Promise<void> {
  const sequence = ++openSequence;
  flushSave();
  useApp.setState({
    loading: true,
    draft: null,
    draftExtractedText: null,
    editingId: null,
    selectedId: null,
    hoverId: null,
    waveform: null,
    timelineZoom: 1,
  });
  try {
    const record = await lib().getDocument(key);
    if (!record) throw new Error("not found");
    const [loaded, annotations] = await Promise.all([
      loadDocument({
        type: record.type,
        name: record.name,
        ...(record.data ? { data: record.data } : {}),
        extraPages: record.extraPages,
        deletedPageIds: record.deletedPageIds,
      }),
      lib().getAnnotations(key),
    ]);
    if (sequence !== openSequence) {
      loaded.dispose();
      return;
    }
    useApp.getState().loaded?.dispose();
    useApp.setState({
      currentKey: key,
      currentName: record.name,
      loaded,
      annotations,
      history: [],
      activePageIndex: 0,
      loading: false,
    });
    preferences.set(PREF_LAST_DOCUMENT, key);
    requestView("fit");
    maybeStartTour();

    const videoPage = loaded.pages.find((page) => page.kind === "video");
    if (videoPage && record.data) {
      void audioPeaks(record.data, 720, videoPage.kind === "video" ? videoPage.duration : undefined).then((peaks) => {
        if (sequence === openSequence) useApp.setState({ waveform: peaks });
      });
    }

    const firstPage = loaded.pages[0];
    if (firstPage && (!record.thumbnail || record.pageCount !== loaded.pages.length)) {
      const thumbnail = record.thumbnail ?? (await createThumbnail(firstPage).catch(() => ""));
      await lib().updateDocument(key, { thumbnail, pageCount: loaded.pages.length });
      await refreshDocuments();
    }
  } catch (error) {
    if (sequence !== openSequence) return;
    useApp.setState({ loading: false });
    const message = error instanceof UnsupportedFileError ? t("unsupported") : String((error as Error)?.message ?? error);
    showToast(t("loadFailed", { message }));
  }
}

/** Re-renders the current document after its pages changed, keeping the view. */
async function reloadCurrent(): Promise<void> {
  const { currentKey } = useApp.getState();
  if (!currentKey) return;
  const record = await lib().getDocument(currentKey);
  if (!record) return;
  const loaded = await loadDocument({
    type: record.type,
    name: record.name,
    ...(record.data ? { data: record.data } : {}),
    extraPages: record.extraPages,
    deletedPageIds: record.deletedPageIds,
  });
  useApp.getState().loaded?.dispose();
  useApp.setState((state) => ({
    loaded,
    activePageIndex: Math.min(state.activePageIndex, Math.max(0, loaded.pages.length - 1)),
  }));
  const firstPage = loaded.pages[0];
  const thumbnail = !record.thumbnail && firstPage ? await createThumbnail(firstPage).catch(() => "") : undefined;
  await lib().updateDocument(currentKey, { pageCount: loaded.pages.length, ...(thumbnail ? { thumbnail } : {}) });
  await refreshDocuments();
}

export async function pasteImage(file: File): Promise<void> {
  const state = useApp.getState();
  if (state.currentKey && state.loaded) {
    const page = await lib().appendPage(state.currentKey, file, state.loaded.mainPageCount + 1);
    await reloadCurrent();
    const index = useApp.getState().loaded?.pages.findIndex((item) => item.id === page.pageId) ?? -1;
    if (index >= 0) goToPage(index);
    else requestView("focus-page", page.pageId);
  } else {
    const board = await lib().addBoard(t("pastedBoard"));
    await lib().appendPage(board.key, file, 1);
    await refreshDocuments();
    await openDocument(board.key);
  }
  showToast(t("pasted"));
}

export async function pasteFromClipboardButton(): Promise<void> {
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const type = item.types.find((value) => value.startsWith("image/"));
      if (!type) continue;
      const blob = await item.getType(type);
      await pasteImage(new File([blob], `pasted-${Date.now()}.png`, { type }));
      return;
    }
    showToast(t("noClipboardImage"));
  } catch {
    showToast(t("pasteShortcut"));
  }
}

/** Adds dropped or chosen images to the open document as new pages. */
export async function appendImages(files: readonly File[]): Promise<void> {
  const images = files.filter((file) => fileFamily(file.type, file.name) === "image");
  const others = files.filter((file) => fileFamily(file.type, file.name) !== "image");
  const state = useApp.getState();
  if (!state.currentKey || !state.loaded || images.length === 0) {
    await openFiles(files);
    return;
  }
  let lastPageId = "";
  for (const file of images) {
    const current = useApp.getState().loaded;
    const page = await lib().appendPage(state.currentKey, file, (current?.mainPageCount ?? 0) + 1);
    lastPageId = page.pageId;
  }
  await reloadCurrent();
  if (lastPageId) requestView("focus-page", lastPageId);
  showToast(images.length === 1 ? t("pasted") : t("addedPages", { n: images.length }));
  if (others.length) await openFiles(others);
}

export async function createBoard(): Promise<void> {
  const board = await lib().addBoard(t("newBoard"));
  await refreshDocuments();
  await openDocument(board.key);
}

export async function renameDocument(key: string, name: string): Promise<void> {
  const value = name.trim();
  if (!value) return;
  await lib().updateDocument(key, { name: value });
  if (useApp.getState().currentKey === key) useApp.setState({ currentName: value });
  await refreshDocuments();
}

export async function deleteDocuments(keys: readonly string[]): Promise<void> {
  for (const key of keys) {
    if (useApp.getState().currentKey === key) {
      clearTimeout(saveTimer);
      useApp.getState().loaded?.dispose();
      useApp.setState({ currentKey: null, currentName: "", loaded: null, annotations: [], history: [], draft: null, editingId: null, selectedId: null });
    }
    await lib().deleteDocument(key);
  }
  await refreshDocuments();
  showToast(t("deleted"));
}

export async function deletePage(pageId: string): Promise<void> {
  const { currentKey, annotations } = useApp.getState();
  if (!currentKey) return;
  flushSave();
  await lib().deletePage(currentKey, pageId);
  useApp.setState({ annotations: annotations.filter((annotation) => annotation.pageId !== pageId), history: [] });
  await reloadCurrent();
}

export async function deleteDocument(key: string): Promise<void> {
  if (useApp.getState().currentKey === key) {
    clearTimeout(saveTimer);
    useApp.getState().loaded?.dispose();
    useApp.setState({ currentKey: null, currentName: "", loaded: null, annotations: [], history: [], draft: null, editingId: null, selectedId: null });
  }
  await lib().deleteDocument(key);
  await refreshDocuments();
  showToast(t("deleted"));
}

/* ---------------- annotations ---------------- */

let changeListener: (() => void) | null = null;

/** Lets the share sync hear about local annotation edits. */
export function onLocalAnnotationChange(listener: (() => void) | null): void {
  changeListener = listener;
}

function scheduleSave(): void {
  changeListener?.();
  // Clients have no local library: their edits live on the share server.
  if (useApp.getState().mode === "client") return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 150);
}

function flushSave(): void {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  const { currentKey, annotations, mode } = useApp.getState();
  if (mode === "client" || !currentKey || !library) return;
  void library.saveAnnotations(currentKey, annotations).catch((error) => console.error("Saving annotations failed", error));
}

/** Annotations that arrived from the share server: shown and saved, but not undoable. */
export function applyRemoteAnnotations(annotations: Annotation[]): void {
  const { editingId, draft, selectedId } = useApp.getState();
  const ids = new Set(annotations.map((annotation) => annotation.id));
  useApp.setState({
    annotations,
    // Close an editor whose annotation the other side deleted.
    editingId: editingId && (ids.has(editingId) || draft?.id === editingId) ? editingId : null,
    selectedId: selectedId && (ids.has(selectedId) || draft?.id === selectedId) ? selectedId : null,
  });
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 150);
}

export function getLibrary(): Library {
  return lib();
}

/** Name written on new annotations once a review is shared, so each side can tell who said what. */
function currentAuthor(): string | undefined {
  const { client, currentShare } = useApp.getState();
  if (client) return client.name || undefined;
  return currentShare ? preferences.get(PREF_DESIGNER_NAME) || undefined : undefined;
}

function commitAnnotations(next: Annotation[]): void {
  useApp.setState((state) => ({ annotations: next, history: pushHistory(state) }));
  scheduleSave();
}

function isVideoPage(pageId: string): boolean {
  return useApp.getState().loaded?.pages.some((page) => page.id === pageId && page.kind === "video") ?? false;
}

export interface BeginDraftOptions {
  kind?: AnnotationKind;
  edit?: TextEdit;
  extractedText?: string;
}

export function beginDraft(pageId: string, shape: AnnotationShape, options: BeginDraftOptions = {}): Annotation {
  // On a video page the annotation belongs to the frame on screen right now.
  let videoTime: number | undefined;
  if (isVideoPage(pageId) && player.active) {
    player.pause();
    videoTime = player.time();
  }
  const author = currentAuthor();
  const draft = createAnnotation({
    pageId,
    shape,
    ...(options.kind ? { kind: options.kind } : {}),
    ...(options.edit ? { edit: options.edit } : {}),
    ...(videoTime === undefined ? {} : { videoTime }),
    ...(author ? { author } : {}),
  });
  useApp.setState({
    draft,
    draftExtractedText: options.extractedText?.trim() || null,
    editingId: draft.id,
    selectedId: draft.id,
  });
  return draft;
}

export function setDraftExtractedText(draftId: string, text: string): void {
  const cleaned = text.trim();
  if (!cleaned || useApp.getState().draft?.id !== draftId) return;
  useApp.setState({ draftExtractedText: cleaned });
}

/** Quick comment on the whole current video frame. */
export function addFrameComment(text: string): void {
  const value = text.trim();
  const page = useApp.getState().loaded?.pages.find((item) => item.kind === "video");
  if (!value || !page || !player.active) return;
  player.pause();
  const author = currentAuthor();
  const annotation = createAnnotation({
    pageId: page.id,
    shape: { type: "rect", x: 0, y: 0, width: 100, height: 100 },
    text: value,
    videoTime: player.time(),
    ...(author ? { author } : {}),
  });
  commitAnnotations([...useApp.getState().annotations, annotation]);
  useApp.setState({ selectedId: annotation.id });
}

export function navigateVideoAnnotation(direction: "previous" | "next"): void {
  const target = adjacentAnnotation(useApp.getState().annotations, player.time(), direction);
  if (target) selectAnnotation(target.id, true);
}

export interface EditorValues {
  kind: AnnotationKind;
  text: string;
  edit?: TextEdit;
  images: string[];
}

export function submitEditor(values: EditorValues): void {
  const { draft, editingId, annotations } = useApp.getState();
  if (!editingId) return;
  const apply = (annotation: Annotation): Annotation => {
    const next: Annotation = { ...annotation, kind: values.kind, text: values.text.trim(), images: values.images };
    if (values.kind === "edit" && values.edit && (values.edit.from.trim() || values.edit.to.trim())) {
      next.edit = { from: values.edit.from.trim(), to: values.edit.to.trim() };
    } else {
      delete next.edit;
    }
    if (next.images.length === 0) delete next.imageAnchors;
    return touch(next);
  };

  if (draft && draft.id === editingId) {
    const next = apply(draft);
    useApp.setState({ draft: null, draftExtractedText: null, editingId: null });
    if (isCommittable(next)) {
      commitAnnotations([...annotations, next]);
      useApp.setState({ selectedId: next.id });
    } else {
      useApp.setState({ selectedId: null });
    }
    return;
  }

  const current = annotations.find((annotation) => annotation.id === editingId);
  useApp.setState({ editingId: null });
  if (!current) return;
  const next = apply(current);
  if (!isCommittable(next)) return;
  commitAnnotations(annotations.map((annotation) => (annotation.id === editingId ? next : annotation)));
}

export function cancelEditor(): void {
  const { draft, editingId } = useApp.getState();
  if (draft && draft.id === editingId) {
    useApp.setState({ draft: null, draftExtractedText: null, editingId: null, selectedId: null });
  } else {
    useApp.setState({ editingId: null });
  }
}

export function openEditor(id: string): void {
  const { draft, annotations, loaded, pageLayout, activePageIndex } = useApp.getState();
  if (draft) useApp.setState({ draft: null, draftExtractedText: null });
  const target = annotations.find((annotation) => annotation.id === id);
  seekToAnnotation(target);
  if (target && pageLayout === "single" && loaded) {
    const pageIndex = loaded.pages.findIndex((page) => page.id === target.pageId);
    if (pageIndex >= 0 && pageIndex !== activePageIndex) {
      useApp.setState({ activePageIndex: pageIndex });
    }
  }
  useApp.setState({ editingId: id, selectedId: id });
}

/** Timed annotations only show near their moment, so jump there first. */
function seekToAnnotation(annotation: Annotation | undefined): void {
  if (!annotation || !isTimed(annotation) || !player.active || !isVideoPage(annotation.pageId)) return;
  player.pause();
  player.seek(annotation.videoTime);
}

export function deleteAnnotation(id: string): void {
  const { annotations, draft } = useApp.getState();
  if (draft?.id === id) {
    cancelEditor();
    return;
  }
  if (!annotations.some((annotation) => annotation.id === id)) return;
  commitAnnotations(annotations.filter((annotation) => annotation.id !== id));
  useApp.setState((state) => ({
    selectedId: state.selectedId === id ? null : state.selectedId,
    editingId: state.editingId === id ? null : state.editingId,
  }));
}

export function updateShape(id: string, shape: AnnotationShape): void {
  const { annotations, draft } = useApp.getState();
  if (draft?.id === id) {
    useApp.setState({ draft: { ...draft, shape } });
    return;
  }
  commitAnnotations(annotations.map((annotation) => (annotation.id === id ? touch({ ...annotation, shape }) : annotation)));
}

export function updateArrow(id: string, arrow: Annotation["arrow"] | null): void {
  const { annotations } = useApp.getState();
  commitAnnotations(
    annotations.map((annotation) => {
      if (annotation.id !== id) return annotation;
      const next = { ...annotation };
      if (arrow) next.arrow = arrow;
      else delete next.arrow;
      return touch(next);
    }),
  );
}

export function undo(): void {
  const { history } = useApp.getState();
  const previous = history[history.length - 1];
  if (!previous) return;
  useApp.setState({ annotations: previous, history: history.slice(0, -1), draft: null, draftExtractedText: null, editingId: null });
  scheduleSave();
}

export function selectAnnotation(id: string | null, focus = false): void {
  useApp.setState({ selectedId: id });
  if (id && focus) {
    const { annotations, loaded, pageLayout, activePageIndex } = useApp.getState();
    const target = annotations.find((annotation) => annotation.id === id);
    seekToAnnotation(target);
    if (target && pageLayout === "single" && loaded) {
      const pageIndex = loaded.pages.findIndex((page) => page.id === target.pageId);
      if (pageIndex >= 0 && pageIndex !== activePageIndex) {
        useApp.setState({ activePageIndex: pageIndex });
      }
    }
    requestView("focus-annotation", id);
  }
}

/* ---------------- view ---------------- */

export function goToPage(index: number): void {
  const { loaded, activePageIndex, pageLayout, editingId } = useApp.getState();
  if (!loaded || loaded.pages.length === 0) return;
  const next = Math.min(loaded.pages.length - 1, Math.max(0, index));
  if (next === activePageIndex && pageLayout === "single") return;
  if (editingId) {
    if (editorState.dirty) {
      showToast(t("editorHint"));
      editorState.flash?.();
      return;
    }
    cancelEditor();
  }
  useApp.setState({ activePageIndex: next });
  if (pageLayout === "single") requestView("fit");
  else requestView("focus-page", loaded.pages[next]!.id);
}

export function stepPage(delta: -1 | 1): void {
  goToPage(useApp.getState().activePageIndex + delta);
}

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

export function setView(zoom: number, pan: { x: number; y: number }): void {
  useApp.setState({ zoom: clampZoom(zoom), pan });
}

window.addEventListener("beforeunload", flushSave);
