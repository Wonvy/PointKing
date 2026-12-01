/**
 * Sharing: the designer creates a link + 6-digit code for the open document;
 * the client opens /s/:id, enters the code and reviews. Both sides keep their
 * annotations in step through ShareSync.
 */
import type { ShareLink } from "@pointking/library";
import { audioPeaks, loadDocument } from "@pointking/viewer";
import * as api from "./api";
import { applyRemoteAnnotations, getLibrary, onLocalAnnotationChange, refreshDocuments } from "./actions";
import { isDesktop, localApiBase, startLocalSharing, watchLocalShare } from "./desktop";
import { ShareSync } from "./shareSync";
import { PREF_DESIGNER_NAME, maybeStartTour, preferences, requestView, showToast, t, useApp } from "./store";

export const PREF_SERVER = "pointking2.server";
export { PREF_DESIGNER_NAME };
export const PREF_CLIENT_NAME = "pointking2.clientName";

let sync: ShareSync | null = null;

/**
 * The app's own base URL when the share server serves it over HTTP. Empty in
 * the desktop app, whose pages come from tauri://localhost (macOS) or
 * http://tauri.localhost (Windows) rather than from a share server.
 */
export function appBase(): string {
  const desktop = "__TAURI_INTERNALS__" in window || location.hostname === "tauri.localhost";
  return !desktop && /^https?:$/.test(location.protocol) ? new URL(".", document.baseURI).toString() : "";
}

export function defaultServer(): string {
  return preferences.get(PREF_SERVER) || (import.meta.env.VITE_PK_SERVER as string | undefined) || appBase();
}

export function normalizeServer(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const url = new URL(withScheme);
  return url.toString().endsWith("/") ? url.toString() : `${url.toString()}/`;
}

function startSync(target: api.ShareTarget, initial?: api.ServerState): void {
  stopSync();
  sync = new ShareSync(
    target,
    {
      getLocal: () => useApp.getState().annotations,
      setLocal: applyRemoteAnnotations,
      onStatus: (status) => {
        // A client whose code was changed, or whose link was stopped or
        // expired, goes back to the access-code page instead of looking at a
        // copy that no longer syncs.
        if (status === "gone" && useApp.getState().mode === "client") leaveShare();
        else useApp.setState({ shareStatus: status });
      },
    },
    initial,
  );
  onLocalAnnotationChange(() => sync?.nudge());
  sync.start();
}

function stopSync(): void {
  sync?.stop();
  sync = null;
  onLocalAnnotationChange(null);
  useApp.setState({ shareStatus: "idle" });
}

window.addEventListener("pagehide", () => void sync?.flush());

/* ---------------- designer ---------------- */

/**
 * Where the designer's own API calls go: the share server, or, for a share
 * served from this computer, the desktop app's loopback server (so managing
 * it never depends on the tunnel).
 */
async function ownerTarget(share: ShareLink): Promise<api.ShareTarget> {
  return { server: share.local ? await localApiBase() : share.server, id: share.id, ownerToken: share.ownerToken };
}

/** Follows the open document: syncs with its share, if it has one. */
export function watchDesignerShare(): () => void {
  let generation = 0;
  return useApp.subscribe((state, previous) => {
    if (state.mode !== "designer" || state.currentKey === previous.currentKey) return;
    const key = state.currentKey;
    const run = ++generation;
    stopSync();
    useApp.setState({ currentShare: null });
    if (!key) return;
    void getLibrary()
      .getDocument(key)
      .then(async (record) => {
        if (run !== generation || !record?.share) return;
        useApp.setState({ currentShare: record.share });
        const target = await ownerTarget(record.share).catch(() => null);
        if (run !== generation || !target) return;
        startSync(target);
        // Clients can only reach a local share while the tunnel is up.
        if (record.share.local) void startLocalSharing().catch(() => {});
      });
  });
}

/**
 * Desktop only: keeps local shares reachable. Brings the tunnel back after a
 * restart when any document is shared from this computer, and rewrites their
 * links when Cloudflare hands out a new address.
 */
export function initLocalSharing(): () => void {
  if (!isDesktop()) return () => {};
  let resumed = false;
  const resume = () => {
    if (resumed || !useApp.getState().documents.some((document) => document.share?.local)) return;
    resumed = true;
    void startLocalSharing().catch(() => {});
  };
  resume();
  const unsubscribe = useApp.subscribe((state, previous) => {
    if (state.documents !== previous.documents) resume();
  });
  const unwatch = watchLocalShare((status) => {
    if (status.state === "online" && status.publicUrl) void followTunnelAddress(status.publicUrl);
  });
  return () => {
    unsubscribe();
    unwatch();
  };
}

let following = Promise.resolve();

/** Points every local share at the tunnel's current address. */
function followTunnelAddress(url: string): Promise<void> {
  following = following.then(async () => {
    const library = getLibrary();
    let changed = false;
    for (const document of await library.listDocuments()) {
      if (document.share?.local && document.share.server !== url) {
        await library.updateDocument(document.key, { share: { ...document.share, server: url } });
        changed = true;
      }
    }
    const current = useApp.getState().currentShare;
    if (current?.local && current.server !== url) useApp.setState({ currentShare: { ...current, server: url } });
    if (changed) {
      await refreshDocuments();
      showToast(t("shareAddressChanged"));
    }
  });
  return following;
}

/**
 * Shares the open document. `server` is a share server's base URL, or null to
 * share from this computer (desktop app: built-in server + Cloudflare tunnel).
 */
export async function createShareForCurrent(
  server: string | null,
  expiresInDays: number | null,
  inviter: string,
  onProgress: (done: number, total: number) => void,
): Promise<ShareLink> {
  const { currentKey, annotations } = useApp.getState();
  if (!currentKey) throw new Error("No document open");
  const library = getLibrary();
  const record = await library.getDocument(currentKey);
  if (!record) throw new Error("Document not found");

  const uploads: { key: string; data: ArrayBuffer }[] = [];
  const files: api.CreateShareInput["document"]["files"] = [];
  if (record.data) {
    files.push({ key: "main", name: record.name, type: record.type, size: record.data.byteLength });
    uploads.push({ key: "main", data: record.data });
  }
  for (const page of record.extraPages) {
    const key = `page-${page.pageId}`;
    files.push({ key, pageId: page.pageId, name: page.name, type: page.type, size: page.data.byteLength });
    uploads.push({ key, data: page.data });
  }

  const local = server === null;
  const clientBase = local ? (await startLocalSharing()).publicUrl : server;
  const apiBase = local ? await localApiBase() : server;
  const created = await api.createShare(apiBase, {
    title: record.name,
    inviter,
    expiresInDays,
    document: { name: record.name, type: record.type, kind: record.kind, deletedPageIds: record.deletedPageIds, files },
    annotations,
  });
  const share: ShareLink = {
    id: created.id,
    ownerToken: created.ownerToken,
    pin: created.pin,
    server: clientBase,
    ...(local ? { local: true } : {}),
    expiresAt: created.expiresAt,
    createdAt: Date.now(),
  };
  const target = await ownerTarget(share);
  onProgress(0, uploads.length);
  for (const [index, upload] of uploads.entries()) {
    await api.uploadFile(target, upload.key, upload.data);
    onProgress(index + 1, uploads.length);
  }

  if (!local) preferences.set(PREF_SERVER, server);
  preferences.set(PREF_DESIGNER_NAME, inviter);
  await library.updateDocument(currentKey, { share });
  await refreshDocuments();
  if (useApp.getState().currentKey === currentKey) {
    useApp.setState({ currentShare: share });
    startSync(target);
  }
  return share;
}

async function saveShare(share: ShareLink | null): Promise<void> {
  const { currentKey } = useApp.getState();
  if (!currentKey) return;
  await getLibrary().updateDocument(currentKey, { share: share ?? undefined });
  useApp.setState({ currentShare: share });
  await refreshDocuments();
}

export async function rotateSharePin(): Promise<void> {
  const share = useApp.getState().currentShare;
  if (!share) return;
  const { pin } = await api.rotatePin(await ownerTarget(share));
  await saveShare({ ...share, pin });
  showToast(t("shareCodeChanged"));
}

export async function changeShareExpiry(expiresInDays: number | null): Promise<void> {
  const share = useApp.getState().currentShare;
  if (!share) return;
  const { expiresAt } = await api.setExpiry(await ownerTarget(share), expiresInDays);
  await saveShare({ ...share, expiresAt });
}

export async function stopSharing(): Promise<void> {
  const share = useApp.getState().currentShare;
  if (!share) return;
  try {
    await api.stopShare(await ownerTarget(share));
  } catch (error) {
    // Already gone on the server: forget it locally anyway.
    if (!(error instanceof api.ApiError && (error.status === 404 || error.status === 410))) throw error;
  }
  stopSync();
  await saveShare(null);
  showToast(t("shareStopped"));
}

/** Forget a share the server no longer has (expired or stopped elsewhere). */
export async function forgetShare(): Promise<void> {
  stopSync();
  await saveShare(null);
}

export async function fetchAccessLog(): Promise<api.AccessEntry[]> {
  const share = useApp.getState().currentShare;
  if (!share) return [];
  return (await api.accessLog(await ownerTarget(share))).access;
}

export function shareMessage(share: ShareLink, title: string, language: "zh" | "en"): string {
  const date = share.expiresAt
    ? new Intl.DateTimeFormat(language === "zh" ? "zh-CN" : "en", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(
        share.expiresAt,
      )
    : "";
  return t("shareCopyText", {
    title,
    link: api.shareLink(share.server, share.id),
    pin: share.pin,
    expiry: date ? t("shareExpiryText", { date }) : "",
  });
}

/* ---------------- client ---------------- */

/** Share id when the app was opened from a share link (/s/:id). */
export function shareIdFromLocation(): string | null {
  return /\/s\/([A-Za-z0-9_-]{16,64})\/?$/.exec(location.pathname)?.[1] ?? null;
}

/** Back to the access-code page; the Gate re-checks the link and explains why. */
function leaveShare(): void {
  stopSync();
  useApp.getState().loaded?.dispose();
  useApp.setState({
    client: null,
    gateNotice: "revoked",
    currentKey: null,
    currentName: "",
    loaded: null,
    annotations: [],
    history: [],
    draft: null,
    editingId: null,
    selectedId: null,
    waveform: null,
  });
}

export function clientTarget(id: string): api.ShareTarget {
  return { server: appBase(), id };
}

export async function enterShare(id: string, meta: api.ShareMeta, name: string): Promise<void> {
  const target = clientTarget(id);
  useApp.setState({ loading: true });
  try {
    const document = await api.fetchDocument(target);
    if (document.files.some((file) => !file.uploaded)) throw new api.ApiError(409, "file_not_ready");
    const main = document.files.find((file) => file.key === "main");
    const [data, extraPages, state] = await Promise.all([
      main ? api.fetchFile(target, main.key) : Promise.resolve(undefined),
      Promise.all(
        document.files
          .filter((file) => file.pageId !== undefined)
          .map(async (file) => ({ pageId: file.pageId as string, type: file.type, data: await api.fetchFile(target, file.key) })),
      ),
      api.fetchAnnotations(target, 0),
    ]);
    const loaded = await loadDocument({
      type: document.type,
      name: document.name,
      ...(data ? { data } : {}),
      extraPages,
      deletedPageIds: document.deletedPageIds,
    });
    const initial = state ?? { revision: 0, annotations: [], tombstones: [] };
    useApp.getState().loaded?.dispose();
    useApp.setState({
      client: { shareId: id, name, inviter: meta.inviter },
      gateNotice: null,
      currentKey: `share:${id}`,
      currentName: document.title,
      loaded,
      annotations: initial.annotations,
      history: [],
      loading: false,
      tool: "annotate",
    });
    requestView("fit");
    maybeStartTour();
    startSync(target, initial);
    const video = loaded.pages.find((page) => page.kind === "video");
    if (video?.kind === "video" && data) {
      void audioPeaks(data, 720, video.duration).then((peaks) => useApp.setState({ waveform: peaks }));
    }
  } catch (error) {
    useApp.setState({ loading: false });
    throw error;
  }
}
