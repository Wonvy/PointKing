/**
 * Shares on disk: one folder per share holding share.json and the uploaded
 * files. Writes are atomic (temp file + rename) and serialized per share.
 */
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import type { Annotation, Tombstone } from "@shibamark/annotate";

export const SHARE_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
export const FILE_KEY_PATTERN = /^(main|page-[A-Za-z0-9_-]{1,40})$/;

export interface StoredFile {
  key: string;
  pageId?: string;
  name: string;
  type: string;
  size: number;
  uploaded: boolean;
}

export interface AccessEntry {
  name: string;
  ip: string;
  at: number;
  userAgent: string;
}

export interface ShareRecord {
  id: string;
  ownerTokenHash: string;
  title: string;
  inviter: string;
  createdAt: number;
  /** null = no expiry. */
  expiresAt: number | null;
  /** Missing/true = 6-digit access code required; false = open link without PIN. */
  requirePin?: boolean;
  pin: { salt: string; hash: string; version: number };
  attempts: { consecutive: number; lockedUntil: number; total: number; frozen: boolean };
  document: { name: string; type: string; kind: "file" | "board"; deletedPageIds: string[]; files: StoredFile[] };
  annotations: Annotation[];
  tombstones: Tombstone[];
  revision: number;
  access: AccessEntry[];
}

export class ShareStore {
  private readonly cache = new Map<string, ShareRecord>();
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(private readonly root: string) {}

  async init(): Promise<void> {
    await mkdir(this.root, { recursive: true });
  }

  directory(id: string): string {
    if (!SHARE_ID_PATTERN.test(id)) throw new Error("Invalid share id");
    const directory = resolve(this.root, id);
    if (!directory.startsWith(resolve(this.root) + sep)) throw new Error("Invalid share path");
    return directory;
  }

  filePath(id: string, key: string): string {
    if (!FILE_KEY_PATTERN.test(key)) throw new Error("Invalid file key");
    return join(this.directory(id), "files", key);
  }

  async get(id: string): Promise<ShareRecord | null> {
    if (!SHARE_ID_PATTERN.test(id)) return null;
    const cached = this.cache.get(id);
    if (cached) return cached;
    try {
      const record = JSON.parse(await readFile(join(this.directory(id), "share.json"), "utf8")) as ShareRecord;
      if (record.id !== id) return null;
      this.cache.set(id, record);
      return record;
    } catch {
      return null;
    }
  }

  /** Runs `change` on the latest record and persists it, one change at a time per share. */
  update<T>(id: string, change: (record: ShareRecord) => T | Promise<T>): Promise<T> {
    const run = async () => {
      const record = await this.get(id);
      if (!record) throw new Error("Share not found");
      const result = await change(record);
      await this.write(record);
      return result;
    };
    const previous = this.queues.get(id) ?? Promise.resolve();
    const next = previous.then(run, run);
    this.queues.set(
      id,
      next.catch(() => undefined),
    );
    return next;
  }

  async create(record: ShareRecord): Promise<void> {
    await mkdir(join(this.directory(record.id), "files"), { recursive: true });
    await this.write(record);
  }

  async remove(id: string): Promise<void> {
    this.cache.delete(id);
    this.queues.delete(id);
    await rm(this.directory(id), { recursive: true, force: true });
  }

  async ids(): Promise<string[]> {
    const entries = await readdir(this.root, { withFileTypes: true }).catch(() => []);
    return entries.filter((entry) => entry.isDirectory() && SHARE_ID_PATTERN.test(entry.name)).map((entry) => entry.name);
  }

  private async write(record: ShareRecord): Promise<void> {
    this.cache.set(record.id, record);
    const directory = this.directory(record.id);
    const temporary = join(directory, `share.json.${process.pid}.tmp`);
    await writeFile(temporary, JSON.stringify(record), "utf8");
    await rename(temporary, join(directory, "share.json"));
  }
}
