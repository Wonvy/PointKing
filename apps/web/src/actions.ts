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
import { UnsupportedFileError, configurePdfWorker, createThumbnail, fileFamily, loadDocument } from "@pointking/viewer";
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import {
  MAX_ZOOM,
  MIN_ZOOM,
  PREF_LAST_DOCUMENT,
  maybeStartTour,
  preferences,
  pushHistory,
  requestView,
  showToast,
  t,
  useApp,
} from "./store";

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
    if (family === "video") {
      showToast(t("videoPending"));
      continue;
    }
    if (family !== "pdf" && family !== "image") {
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
  useApp.setState({ loading: true, draft: null, editingId: null, selectedId: null, hoverId: null });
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
      loading: false,
    });
    preferences.set(PREF_LAST_DOCUMENT, key);
    requestView("fit");
    maybeStartTour();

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
  useApp.setState({ loaded });
  await lib().updateDocument(currentKey, { pageCount: loaded.pages.length });
  await refreshDocuments();
}

export async function pasteImage(file: File): Promise<void> {
  const state = useApp.getState();
  if (state.currentKey && state.loaded) {
    const page = await lib().appendPage(state.currentKey, file, state.loaded.mainPageCount + 1);
    await reloadCurrent();
    requestView("focus-page", page.pageId);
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

function scheduleSave(): void {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 150);
}

function flushSave(): void {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  const { currentKey, annotations } = useApp.getState();
  if (!currentKey || !library) return;
  void library.saveAnnotations(currentKey, annotations).catch((error) => console.error("Saving annotations failed", error));
}

function commitAnnotations(next: Annotation[]): void {
  useApp.setState((state) => ({ annotations: next, history: pushHistory(state) }));
  scheduleSave();
}

export function beginDraft(pageId: string, shape: AnnotationShape): void {
  const draft = createAnnotation({ pageId, shape });
  useApp.setState({ draft, editingId: draft.id, selectedId: draft.id });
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
    useApp.setState({ draft: null, editingId: null });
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
    useApp.setState({ draft: null, editingId: null, selectedId: null });
  } else {
    useApp.setState({ editingId: null });
  }
}

export function openEditor(id: string): void {
  const { draft } = useApp.getState();
  if (draft) useApp.setState({ draft: null });
  useApp.setState({ editingId: id, selectedId: id });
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

export function undo(): void {
  const { history } = useApp.getState();
  const previous = history[history.length - 1];
  if (!previous) return;
  useApp.setState({ annotations: previous, history: history.slice(0, -1), draft: null, editingId: null });
  scheduleSave();
}

export function selectAnnotation(id: string | null, focus = false): void {
  useApp.setState({ selectedId: id });
  if (id && focus) requestView("focus-annotation", id);
}

/* ---------------- view ---------------- */

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

export function setView(zoom: number, pan: { x: number; y: number }): void {
  useApp.setState({ zoom: clampZoom(zoom), pan });
}

window.addEventListener("beforeunload", flushSave);
