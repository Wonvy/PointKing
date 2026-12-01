/** Thin client for the share server (apps/server). */
import type { Annotation, ChangeSet, SharedState } from "@pointking/annotate";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

export interface ShareTarget {
  server: string;
  id: string;
  /** Present for the designer; clients authenticate with the access cookie. */
  ownerToken?: string;
}

export interface ServerState extends SharedState {
  revision: number;
}

/** Joins a server base URL ("https://host/" or "https://host/sub/") with an API path. */
export function apiUrl(server: string, path: string): string {
  const base = server.endsWith("/") ? server : `${server}/`;
  return new URL(path.replace(/^\//, ""), base).toString();
}

export function shareLink(server: string, id: string): string {
  return apiUrl(server, `s/${id}`);
}

async function request<T>(target: Pick<ShareTarget, "server" | "ownerToken">, path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (target.ownerToken) headers.set("Authorization", `Bearer ${target.ownerToken}`);
  if (init.body && typeof init.body === "string") headers.set("Content-Type", "application/json");
  let response: Response;
  try {
    response = await fetch(apiUrl(target.server, path), { ...init, headers, credentials: "same-origin" });
  } catch {
    throw new ApiError(0, "network");
  }
  const text = await response.text();
  const data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!response.ok) {
    const { error, ...extra } = data;
    throw new ApiError(response.status, typeof error === "string" ? error : "http_error", extra);
  }
  return data as T;
}

export interface CreateShareInput {
  title: string;
  inviter: string;
  expiresInDays: number | null;
  requirePin?: boolean;
  document: {
    name: string;
    type: string;
    kind: "file" | "board";
    deletedPageIds: string[];
    files: { key: string; pageId?: string; name: string; type: string; size: number }[];
  };
  annotations: Annotation[];
}

export function createShare(server: string, input: CreateShareInput) {
  return request<{ id: string; ownerToken: string; pin: string | null; requirePin?: boolean; expiresAt: number | null }>(
    { server },
    "/api/shares",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

export async function uploadFile(target: ShareTarget, key: string, data: ArrayBuffer): Promise<void> {
  await request(target, `/api/shares/${target.id}/files/${key}`, {
    method: "PUT",
    headers: { "Content-Type": "application/octet-stream" },
    body: data,
  });
}

export function rotatePin(target: ShareTarget) {
  return request<{ pin: string; requirePin?: boolean }>(target, `/api/shares/${target.id}/pin`, { method: "POST" });
}

export function setExpiry(target: ShareTarget, expiresInDays: number | null) {
  return request<{ expiresAt: number | null }>(target, `/api/shares/${target.id}`, {
    method: "PATCH",
    body: JSON.stringify({ expiresInDays }),
  });
}

export function setRequirePin(target: ShareTarget, requirePin: boolean) {
  return request<{ expiresAt: number | null; requirePin: boolean; pin?: string | null }>(target, `/api/shares/${target.id}`, {
    method: "PATCH",
    body: JSON.stringify({ requirePin }),
  });
}

export function stopShare(target: ShareTarget) {
  return request(target, `/api/shares/${target.id}`, { method: "DELETE" });
}

export interface AccessEntry {
  name: string;
  ip: string;
  at: number;
}

export function accessLog(target: ShareTarget) {
  return request<{ access: AccessEntry[] }>(target, `/api/shares/${target.id}/access`);
}

export interface ShareMeta {
  id: string;
  title: string;
  inviter: string;
  expiresAt: number | null;
  requirePin?: boolean;
  frozen: boolean;
  lockedUntil: number;
  access: "pin" | "open" | "guest" | "owner";
  name?: string;
}

export function fetchMeta(target: ShareTarget) {
  return request<ShareMeta>(target, `/api/shares/${target.id}`);
}

export function unlockShare(target: ShareTarget, pin: string, name: string) {
  return request<{ ok: true; name: string }>(target, `/api/shares/${target.id}/unlock`, {
    method: "POST",
    body: JSON.stringify({ pin, name }),
  });
}

export interface SharedDocument {
  title: string;
  inviter: string;
  name: string;
  type: string;
  kind: "file" | "board";
  deletedPageIds: string[];
  files: { key: string; pageId?: string; name: string; type: string; size: number; uploaded: boolean }[];
}

export function fetchDocument(target: ShareTarget) {
  return request<SharedDocument>(target, `/api/shares/${target.id}/document`);
}

export async function fetchFile(
  target: ShareTarget,
  key: string,
  onProgress?: (loaded: number, total: number) => void,
): Promise<ArrayBuffer> {
  const headers = new Headers();
  if (target.ownerToken) headers.set("Authorization", `Bearer ${target.ownerToken}`);
  let response: Response;
  try {
    response = await fetch(apiUrl(target.server, `/api/shares/${target.id}/files/${key}`), { headers, credentials: "same-origin" });
  } catch {
    throw new ApiError(0, "network");
  }
  if (!response.ok) throw new ApiError(response.status, response.status === 404 ? "file_not_ready" : "http_error");
  const headerTotal = Number(response.headers.get("content-length") || 0);
  if (!onProgress || !response.body) {
    const buffer = await response.arrayBuffer();
    onProgress?.(buffer.byteLength, headerTotal || buffer.byteLength);
    return buffer;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  let lastReport = 0;
  onProgress(0, headerTotal);
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value && value.byteLength > 0) {
      chunks.push(value);
      loaded += value.byteLength;
      const now = Date.now();
      if (now - lastReport >= 60) {
        lastReport = now;
        onProgress(loaded, headerTotal);
      }
    }
  }
  onProgress(loaded, headerTotal || loaded);
  const combined = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined.buffer;
}

export async function fetchAnnotations(target: ShareTarget, revision: number): Promise<ServerState | null> {
  const result = await request<ServerState & { unchanged?: boolean }>(
    target,
    `/api/shares/${target.id}/annotations?revision=${revision}`,
  );
  return result.unchanged ? null : result;
}

export function postAnnotations(target: ShareTarget, changes: ChangeSet) {
  return request<ServerState>(target, `/api/shares/${target.id}/annotations`, {
    method: "POST",
    body: JSON.stringify(changes),
  });
}
