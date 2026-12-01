/**
 * Bridge to the desktop app (apps/desktop). In a plain browser none of this
 * exists and `isDesktop()` is false.
 *
 * The desktop app runs the share server itself and keeps a Cloudflare quick
 * tunnel pointed at it ("share from this computer"). We talk to it through
 * Tauri's always-present `__TAURI_INTERNALS__.invoke`, so the web app needs no
 * Tauri package.
 */

export type TunnelState = "idle" | "downloading" | "connecting" | "online" | "reconnecting" | "error";

export interface LocalShareStatus {
  state: TunnelState;
  /** 0..1 while downloading cloudflared. */
  progress?: number | null;
  /** Bytes still to download the first time. */
  downloadBytes?: number | null;
  /** https://….trycloudflare.com/ — what clients open. */
  publicUrl?: string | null;
  /** http://127.0.0.1:<port>/ — the designer's own API calls go here. */
  apiBase?: string | null;
  /** Error code when state is "error" (see tunnelErrorKey). */
  error?: string | null;
  /** cloudflared is already on this computer, so nothing needs downloading. */
  installed?: boolean;
}

interface TauriInternals {
  invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
}

function tauri(): TauriInternals | null {
  return ((globalThis as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__ ?? null) as TauriInternals | null;
}

export function isDesktop(): boolean {
  return tauri() !== null;
}

function invoke<T>(command: string): Promise<T> {
  const bridge = tauri();
  if (!bridge) return Promise.reject(new Error("local_share_unavailable"));
  // Commands reject with an error code string; normalize to Error.
  return bridge.invoke<T>(command).catch((error: unknown) => {
    throw new Error(typeof error === "string" ? error : String((error as Error)?.message ?? error));
  });
}

/** Ensures a trailing slash so it can be used as a base URL. */
function base(url: string): string {
  return url.endsWith("/") ? url : `${url}/`;
}

let apiBase: Promise<string> | null = null;

/** Starts the built-in share server (no tunnel) and returns its loopback address. */
export function localApiBase(): Promise<string> {
  apiBase ??= invoke<string>("local_share_server")
    .then(base)
    .catch((error) => {
      apiBase = null;
      throw error;
    });
  return apiBase;
}

/** Brings the tunnel up; resolves once clients can reach it, rejects with an error code. */
export async function startLocalSharing(): Promise<LocalShareStatus & { publicUrl: string }> {
  const status = await invoke<LocalShareStatus>("local_share_start");
  return { ...status, publicUrl: base(status.publicUrl ?? "") };
}

export async function localShareStatus(): Promise<LocalShareStatus> {
  const status = await invoke<LocalShareStatus>("local_share_status");
  return status.publicUrl ? { ...status, publicUrl: base(status.publicUrl) } : status;
}

/** Calls `listener` whenever the status changes (polls; the desktop app keeps it in memory). */
export function watchLocalShare(listener: (status: LocalShareStatus) => void, intervalMs = 800): () => void {
  let last = "";
  let alive = true;
  const tick = async () => {
    if (!alive) return;
    try {
      const status = await localShareStatus();
      const key = JSON.stringify(status);
      if (key !== last) {
        last = key;
        listener(status);
      }
    } catch {
      // Not in the desktop app, or it is shutting down.
    }
  };
  void tick();
  const timer = window.setInterval(() => void tick(), intervalMs);
  return () => {
    alive = false;
    window.clearInterval(timer);
  };
}

export interface UpdateInfo {
  version: string;
  currentVersion: string;
  /** Release notes (Markdown). */
  notes?: string | null;
  /** Release time, ms since the epoch. */
  date?: number | null;
}

export interface UpdateProgress {
  state: "idle" | "downloading" | "installing" | "error";
  downloaded: number;
  total?: number | null;
  error?: string | null;
}

/** The installed app's version (e.g. "0.2.0"). */
export const appVersion = (): Promise<string> => invoke<string>("app_version");
/** A newer signed release, or null when up to date. */
export const checkUpdate = (): Promise<UpdateInfo | null> => invoke<UpdateInfo | null>("update_check");
/** Downloads, verifies and installs the update, then restarts the app (never resolves on success). */
export const installUpdate = (): Promise<void> => invoke<void>("update_install");
export const updateProgress = (): Promise<UpdateProgress> => invoke<UpdateProgress>("update_progress");

/** i18n key for a desktop error code. */
export function tunnelErrorKey(
  code: string | null | undefined,
): "tunnelErrorDownload" | "tunnelErrorChecksum" | "tunnelErrorUnsupported" | "tunnelErrorConnect" | "tunnelErrorTimeout" | "tunnelErrorUnavailable" {
  const value = code ?? "";
  if (value.startsWith("tunnel_download")) return "tunnelErrorDownload";
  if (value.startsWith("tunnel_checksum")) return "tunnelErrorChecksum";
  if (value.startsWith("tunnel_unsupported")) return "tunnelErrorUnsupported";
  if (value.startsWith("tunnel_timeout")) return "tunnelErrorTimeout";
  if (value.startsWith("local_share")) return "tunnelErrorUnavailable";
  return "tunnelErrorConnect";
}
