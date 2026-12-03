/**
 * ShibaMark share server: create a share (link + 6-digit access code), gate
 * access with rate limits, serve the uploaded files and merge annotations
 * from designer and client.
 */
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { readFile, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import cookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { applyChanges } from "@shibamark/annotate";
import { hashPin, isPin, newId, newPin, readToken, safeEqual, sha256, signToken, verifyPin } from "./security";
import { FILE_KEY_PATTERN, type ShareRecord, ShareStore, type StoredFile } from "./store";

export interface AppOptions {
  dataDir: string;
  /** Built web app (apps/web/dist); served at / and /s/:id when present. */
  webDir?: string;
  secret: string;
  now?: () => number;
  maxUploadBytes?: number;
}

/** Wrong codes in a row before a 15-minute lock. */
export const LOCK_AFTER = 5;
export const LOCK_MS = 15 * 60 * 1000;
/** Wrong codes in total before the link is frozen until the designer resets it. */
export const FREEZE_AFTER = 20;
/** Unlock attempts per IP per minute, across all shares. */
export const IP_LIMIT = 10;
const ACCESS_LOG_LIMIT = 200;
const DAY = 24 * 60 * 60 * 1000;

type Access = { role: "owner" } | { role: "guest"; name: string };

interface GuestToken {
  id: string;
  v: number;
  name: string;
  exp: number;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

export async function buildApp(options: AppOptions) {
  const now = options.now ?? Date.now;
  const maxUpload = options.maxUploadBytes ?? 1024 * 1024 * 1024;
  const store = new ShareStore(join(options.dataDir, "shares"));
  await store.init();
  const ipAttempts = new Map<string, number[]>();

  const app = Fastify({ logger: false, bodyLimit: 32 * 1024 * 1024, trustProxy: true });
  await app.register(cookie);
  app.addContentTypeParser("application/octet-stream", (_request, payload, done) => done(null, payload));

  // The desktop app calls the API from its own origin with an owner token
  // (no cookies), so a permissive CORS policy is safe here.
  app.addHook("onRequest", async (request, reply) => {
    if (!request.url.startsWith("/api/")) return;
    reply.header("Access-Control-Allow-Origin", "*");
    reply.header("Access-Control-Allow-Headers", "Authorization, Content-Type");
    reply.header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    reply.header("Cache-Control", "no-store");
    if (request.method === "OPTIONS") return reply.code(204).send();
  });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof HttpError) return reply.code(error.status).send({ error: error.code, ...error.extra });
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.code(status).send({ error: "invalid_request" });
    console.error(error);
    return reply.code(500).send({ error: "internal_error" });
  });

  /* ---------------- helpers ---------------- */

  async function load(id: string): Promise<ShareRecord> {
    const record = await store.get(id);
    if (!record) throw new HttpError(404, "share_not_found");
    if (record.expiresAt !== null && record.expiresAt <= now()) throw new HttpError(410, "share_expired");
    return record;
  }

  function cookieName(id: string) {
    return `pk_${id}`;
  }

  function access(request: FastifyRequest, record: ShareRecord): Access | null {
    const header = request.headers.authorization;
    if (header?.startsWith("Bearer ") && safeEqual(sha256(header.slice(7)), record.ownerTokenHash)) {
      return { role: "owner" };
    }
    const token = readToken<GuestToken>(request.cookies[cookieName(record.id)], options.secret);
    if (token && token.id === record.id && token.v === record.pin.version && token.exp > now()) {
      return { role: "guest", name: token.name };
    }
    return null;
  }

  function isPinRequired(record: ShareRecord): boolean {
    return record.requirePin !== false;
  }

  function requireAccess(request: FastifyRequest, record: ShareRecord): Access {
    const granted = access(request, record);
    if (granted) return granted;
    if (!isPinRequired(record)) return { role: "guest", name: "访客" };
    throw new HttpError(401, "pin_required");
  }

  function requireOwner(request: FastifyRequest, record: ShareRecord): void {
    if (access(request, record)?.role !== "owner") throw new HttpError(403, "owner_only");
  }

  function expiryFrom(days: unknown): number | null {
    if (days === null || days === undefined || days === 0) return null;
    const value = Number(days);
    if (![1, 7, 30].includes(value)) throw new HttpError(400, "invalid_expiry");
    return now() + value * DAY;
  }

  function text(value: unknown, max: number): string {
    return String(value ?? "")
      .replace(/[\u0000-\u001f\u007f]/g, "")
      .trim()
      .slice(0, max);
  }

  function ipAllowed(ip: string): { ok: true } | { ok: false; retryAfter: number } {
    const cutoff = now() - 60_000;
    const recent = (ipAttempts.get(ip) ?? []).filter((time) => time > cutoff);
    if (recent.length >= IP_LIMIT) {
      ipAttempts.set(ip, recent);
      return { ok: false, retryAfter: Math.ceil(((recent[0] ?? now()) + 60_000 - now()) / 1000) };
    }
    recent.push(now());
    ipAttempts.set(ip, recent);
    return { ok: true };
  }

  function publicState(record: ShareRecord) {
    return { revision: record.revision, annotations: record.annotations, tombstones: record.tombstones };
  }

  /* ---------------- designer: create & manage ---------------- */

  app.post("/api/shares", async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const documentInput = (body.document ?? {}) as Record<string, unknown>;
    const rawFiles = Array.isArray(documentInput.files) ? documentInput.files.slice(0, 600) : [];
    const files: StoredFile[] = [];
    for (const raw of rawFiles as Record<string, unknown>[]) {
      const key = text(raw?.key, 60);
      if (!FILE_KEY_PATTERN.test(key) || files.some((file) => file.key === key)) throw new HttpError(400, "invalid_file");
      const file: StoredFile = {
        key,
        name: text(raw.name, 240) || key,
        type: text(raw.type, 120) || "application/octet-stream",
        size: Math.max(0, Number(raw.size) || 0),
        uploaded: false,
      };
      if (raw.pageId !== undefined) file.pageId = text(raw.pageId, 40);
      files.push(file);
    }
    if (!files.length) throw new HttpError(400, "no_files");

    const requirePin = body.requirePin !== false;
    const pin = requirePin ? newPin() : null;
    const hashed = pin ? await hashPin(pin) : { salt: "", hash: "" };
    const ownerToken = newId(32);
    const id = newId(16);
    const merged = applyChanges(
      { annotations: [], tombstones: [] },
      { upserts: Array.isArray(body.annotations) ? body.annotations : [], deletes: [] },
      now(),
    );
    const record: ShareRecord = {
      id,
      ownerTokenHash: sha256(ownerToken),
      title: text(body.title, 200) || "ShibaMark",
      inviter: text(body.inviter, 40),
      createdAt: now(),
      // Missing = the default 7 days; null = never expires ("?? 7" used to turn never into 7 days).
      expiresAt: expiryFrom("expiresInDays" in body ? body.expiresInDays : 7),
      requirePin,
      pin: { ...hashed, version: 1 },
      attempts: { consecutive: 0, lockedUntil: 0, total: 0, frozen: false },
      document: {
        name: text(documentInput.name, 240) || "document",
        type: text(documentInput.type, 120),
        kind: documentInput.kind === "board" ? "board" : "file",
        deletedPageIds: Array.isArray(documentInput.deletedPageIds)
          ? documentInput.deletedPageIds.map((value) => text(value, 40)).slice(0, 2000)
          : [],
        files,
      },
      annotations: merged.annotations,
      tombstones: [],
      revision: 1,
      access: [],
    };
    await store.create(record);
    return reply.code(201).send({ id, ownerToken, pin, requirePin, expiresAt: record.expiresAt });
  });

  app.put("/api/shares/:id/files/:key", async (request, reply) => {
    const { id, key } = request.params as { id: string; key: string };
    const record = await load(id);
    requireOwner(request, record);
    const file = record.document.files.find((item) => item.key === key);
    if (!file) throw new HttpError(404, "file_not_declared");
    const declared = Number(request.headers["content-length"] || 0);
    if (declared > maxUpload) throw new HttpError(413, "file_too_large");

    const target = store.filePath(id, key);
    const temporary = `${target}.uploading`;
    let size = 0;
    const body = request.body as Readable;
    body.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxUpload) body.destroy(new HttpError(413, "file_too_large"));
    });
    try {
      await pipeline(body, createWriteStream(temporary));
    } catch (error) {
      await rm(temporary, { force: true });
      throw error instanceof HttpError ? error : new HttpError(400, "upload_failed");
    }
    await rename(temporary, target);
    await store.update(id, (current) => {
      const entry = current.document.files.find((item) => item.key === key);
      if (entry) {
        entry.size = size;
        entry.uploaded = true;
      }
    });
    return reply.code(201).send({ ok: true, size });
  });

  app.post("/api/shares/:id/pin", async (request) => {
    const { id } = request.params as { id: string };
    requireOwner(request, await load(id));
    const pin = newPin();
    const hashed = await hashPin(pin);
    await store.update(id, (record) => {
      // A new code signs everybody out and lifts any lock or freeze.
      record.requirePin = true;
      record.pin = { ...hashed, version: record.pin.version + 1 };
      record.attempts = { consecutive: 0, lockedUntil: 0, total: 0, frozen: false };
    });
    return { pin, requirePin: true };
  });

  app.patch("/api/shares/:id", async (request) => {
    const { id } = request.params as { id: string };
    const existing = await load(id);
    requireOwner(request, existing);
    const body = (request.body ?? {}) as Record<string, unknown>;
    const hasExpiry = "expiresInDays" in body;
    const expiresAt = hasExpiry ? expiryFrom(body.expiresInDays) : undefined;
    const hasRequirePin = "requirePin" in body;
    if (hasRequirePin && typeof body.requirePin !== "boolean") {
      throw new HttpError(400, "invalid_request");
    }
    const nextRequirePin = hasRequirePin ? (body.requirePin as boolean) : undefined;
    let changedPin: string | null | undefined;
    let nextHashedPin: { salt: string; hash: string } | undefined;
    if (nextRequirePin === false && isPinRequired(existing)) {
      changedPin = null;
    } else if (nextRequirePin === true && (!isPinRequired(existing) || !existing.pin.hash)) {
      changedPin = newPin();
      nextHashedPin = await hashPin(changedPin);
    }
    const updated = await store.update(id, (record) => {
      if (hasExpiry) record.expiresAt = expiresAt ?? null;
      if (nextRequirePin === false && isPinRequired(record)) {
        record.requirePin = false;
        record.pin = { salt: "", hash: "", version: record.pin.version + 1 };
        record.attempts = { consecutive: 0, lockedUntil: 0, total: 0, frozen: false };
      } else if (nextRequirePin === true && (!isPinRequired(record) || !record.pin.hash)) {
        record.requirePin = true;
        record.pin = { ...nextHashedPin!, version: record.pin.version + 1 };
        record.attempts = { consecutive: 0, lockedUntil: 0, total: 0, frozen: false };
      }
      return { expiresAt: record.expiresAt, requirePin: isPinRequired(record) };
    });
    return {
      ...updated,
      ...(changedPin !== undefined ? { pin: changedPin } : {}),
    };
  });

  app.delete("/api/shares/:id", async (request) => {
    const { id } = request.params as { id: string };
    const record = await store.get(id);
    if (!record) throw new HttpError(404, "share_not_found");
    requireOwner(request, record);
    await store.remove(id);
    return { ok: true };
  });

  app.get("/api/shares/:id/access", async (request) => {
    const { id } = request.params as { id: string };
    const record = await load(id);
    requireOwner(request, record);
    return { access: record.access, attempts: record.attempts };
  });

  /* ---------------- client: gate ---------------- */

  app.get("/api/shares/:id", async (request) => {
    const { id } = request.params as { id: string };
    const record = await load(id);
    const granted = access(request, record);
    const requirePin = isPinRequired(record);
    return {
      id,
      title: record.title,
      inviter: record.inviter,
      expiresAt: record.expiresAt,
      requirePin,
      frozen: record.attempts.frozen,
      lockedUntil: record.attempts.lockedUntil > now() ? record.attempts.lockedUntil : 0,
      access: granted ? granted.role : requirePin ? "pin" : "open",
      name: granted?.role === "guest" ? granted.name : undefined,
    };
  });

  app.post("/api/shares/:id/unlock", async (request, reply) => {
    const { id } = request.params as { id: string };
    const record = await load(id);
    const body = (request.body ?? {}) as Record<string, unknown>;
    const ip = request.ip || "unknown";
    if (isPinRequired(record)) {
      if (record.attempts.frozen) throw new HttpError(423, "frozen");
      if (record.attempts.lockedUntil > now()) throw new HttpError(423, "locked", { lockedUntil: record.attempts.lockedUntil });
      const allowed = ipAllowed(ip);
      if (!allowed.ok) throw new HttpError(429, "too_many_attempts", { retryAfter: allowed.retryAfter });
      if (!isPin(body.pin)) throw new HttpError(400, "invalid_pin_format");

      const ok = await verifyPin(body.pin, record.pin.salt, record.pin.hash);
      if (!ok) {
        const attempts = await store.update(id, (current) => {
          const next = current.attempts;
          next.consecutive += 1;
          next.total += 1;
          if (next.total >= FREEZE_AFTER) {
            next.frozen = true;
          } else if (next.consecutive >= LOCK_AFTER) {
            next.lockedUntil = now() + LOCK_MS;
            next.consecutive = 0;
          }
          return { ...next };
        });
        if (attempts.frozen) throw new HttpError(423, "frozen");
        if (attempts.lockedUntil > now()) throw new HttpError(423, "locked", { lockedUntil: attempts.lockedUntil });
        throw new HttpError(401, "wrong_pin", { remaining: LOCK_AFTER - attempts.consecutive });
      }
    }

    const name = text(body.name, 30) || "访客";
    const version = await store.update(id, (current) => {
      current.attempts.consecutive = 0;
      current.access.unshift({ name, ip, at: now(), userAgent: text(request.headers["user-agent"], 200) });
      current.access = current.access.slice(0, ACCESS_LOG_LIMIT);
      return current.pin.version;
    });
    const expires = record.expiresAt ?? now() + 365 * DAY;
    reply.setCookie(cookieName(id), signToken({ id, v: version, name, exp: expires } satisfies GuestToken, options.secret), {
      path: "/api/shares/",
      httpOnly: true,
      sameSite: "lax",
      secure: request.protocol === "https",
      expires: new Date(expires),
    });
    return { ok: true, name };
  });

  /* ---------------- shared content ---------------- */

  app.get("/api/shares/:id/document", async (request) => {
    const { id } = request.params as { id: string };
    const record = await load(id);
    requireAccess(request, record);
    return {
      title: record.title,
      inviter: record.inviter,
      name: record.document.name,
      type: record.document.type,
      kind: record.document.kind,
      deletedPageIds: record.document.deletedPageIds,
      files: record.document.files.map(({ key, pageId, name, type, size, uploaded }) => ({
        key,
        pageId,
        name,
        type,
        size,
        uploaded,
      })),
    };
  });

  app.get("/api/shares/:id/files/:key", async (request, reply) => {
    const { id, key } = request.params as { id: string; key: string };
    const record = await load(id);
    requireAccess(request, record);
    const file = record.document.files.find((item) => item.key === key);
    if (!file?.uploaded) throw new HttpError(404, "file_not_ready");
    return sendFile(request, reply, store.filePath(id, key), file);
  });

  app.get("/api/shares/:id/annotations", async (request) => {
    const { id } = request.params as { id: string };
    const record = await load(id);
    requireAccess(request, record);
    const known = Number((request.query as Record<string, string>).revision);
    if (known === record.revision) return { revision: record.revision, unchanged: true };
    return publicState(record);
  });

  app.post("/api/shares/:id/annotations", async (request) => {
    const { id } = request.params as { id: string };
    const record = await load(id);
    const granted = requireAccess(request, record);
    const body = (request.body ?? {}) as Record<string, unknown>;
    const upserts = (Array.isArray(body.upserts) ? body.upserts : []).slice(0, 2000).map((raw) => {
      // Guests always write under the name they entered at the gate.
      if (granted.role !== "guest" || !raw || typeof raw !== "object") return raw;
      return { ...(raw as object), author: (raw as { author?: string }).author || granted.name };
    });
    const deletes = Array.isArray(body.deletes) ? body.deletes.slice(0, 2000) : [];
    return store.update(id, (current) => {
      const result = applyChanges(current, { upserts, deletes }, now());
      if (result.changed) {
        current.annotations = result.annotations;
        current.tombstones = result.tombstones;
        current.revision += 1;
      }
      return publicState(current);
    });
  });

  /* ---------------- web app ---------------- */

  if (options.webDir && existsSync(join(options.webDir, "index.html"))) {
    // Hashed build assets can be cached for a long time; index.html is sent below without caching.
    await app.register(fastifyStatic, { root: options.webDir, index: false, wildcard: true, maxAge: "7d", immutable: true });
    const sendIndex = async (_request: FastifyRequest, reply: FastifyReply) => {
      const html = await readFile(join(options.webDir!, "index.html"), "utf8");
      return reply.header("Cache-Control", "no-cache").type("text/html; charset=utf-8").send(html);
    };
    app.get("/", sendIndex);
    app.get("/s/:id", sendIndex);
  }

  /* ---------------- housekeeping ---------------- */

  async function removeExpired(): Promise<number> {
    let removed = 0;
    for (const id of await store.ids()) {
      const record = await store.get(id);
      if (!record || (record.expiresAt !== null && record.expiresAt <= now())) {
        await store.remove(id);
        removed += 1;
      }
    }
    return removed;
  }

  return { app, store, removeExpired };
}

async function sendFile(request: FastifyRequest, reply: FastifyReply, path: string, file: StoredFile) {
  const info = await stat(path).catch(() => null);
  if (!info?.isFile()) throw new HttpError(404, "file_not_ready");
  const size = info.size;
  reply.header("Accept-Ranges", "bytes");
  reply.header("Content-Type", file.type || "application/octet-stream");
  reply.header("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`);
  reply.header("Cache-Control", "private, no-store");
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(request.headers.range ?? ""));
  if (range && size > 0) {
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
    if (!Number.isFinite(start) || start > end || start >= size) {
      return reply.code(416).header("Content-Range", `bytes */${size}`).send();
    }
    reply.code(206).header("Content-Range", `bytes ${start}-${end}/${size}`).header("Content-Length", end - start + 1);
    return reply.send(createReadStream(path, { start, end }));
  }
  reply.header("Content-Length", size);
  return reply.send(createReadStream(path));
}
