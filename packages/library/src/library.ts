/**
 * Local document library: files, extra pasted pages and annotations, kept in
 * IndexedDB so the app works offline and on the desktop without a server.
 */
import { type Annotation, fromLegacyAnnotations, parseAnnotation } from "@shibamark/annotate";

export const DATABASE_NAME = "pointking2";
const DATABASE_VERSION = 1;
const DOCUMENTS = "documents";
const ANNOTATIONS = "annotations";

export type DocumentKind = "file" | "board";

export interface ExtraPage {
  pageId: string;
  name: string;
  type: string;
  data: ArrayBuffer;
}

export interface DocumentRecord {
  key: string;
  name: string;
  kind: DocumentKind;
  /** MIME type of the main file ("" for boards). */
  type: string;
  size: number;
  /** Main file bytes. Boards have none. */
  data?: ArrayBuffer;
  extraPages: ExtraPage[];
  deletedPageIds: string[];
  createdAt: number;
  updatedAt: number;
  pageCount?: number;
  /** Small JPEG data URL for the file list. */
  thumbnail?: string;
  share?: ShareLink;
}

export type DocumentSummary = Omit<DocumentRecord, "data" | "extraPages"> & { extraPageCount: number };

/** A live share of a document, as known to the designer who created it. */
export interface ShareLink {
  id: string;
  /** Secret that lets this designer manage the share; never shown to clients. */
  ownerToken: string;
  /** Kept locally so the designer can resend it; the server only has a hash. Null when passwordless. */
  pin: string | null;
  /** Base URL clients open, ending with "/" (for a local share: the current tunnel address). */
  server: string;
  /** Served by the desktop app itself through a Cloudflare tunnel. */
  local?: boolean;
  expiresAt: number | null;
  createdAt: number;
}

interface AnnotationRecord {
  docKey: string;
  annotations: Annotation[];
  savedAt: number;
}

export interface FileLike {
  name: string;
  type: string;
  size: number;
  lastModified?: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface LibraryOptions {
  indexedDB?: IDBFactory;
  databaseName?: string;
  now?: () => number;
}

/** Same key scheme as the legacy app, so dropping the same file again reopens it. */
export function documentKeyForFile(file: Pick<FileLike, "name" | "size" | "lastModified">): string {
  return `${file.name}:${file.size}:${file.lastModified || 0}`;
}

export class Library {
  private constructor(
    private readonly db: IDBDatabase,
    private readonly now: () => number,
  ) {}

  static async open(options: LibraryOptions = {}): Promise<Library> {
    const factory = options.indexedDB ?? globalThis.indexedDB;
    if (!factory) throw new Error("IndexedDB is not available");
    const db = await openDatabase(factory, options.databaseName ?? DATABASE_NAME);
    return new Library(db, options.now ?? Date.now);
  }

  close(): void {
    this.db.close();
  }

  async listDocuments(): Promise<DocumentSummary[]> {
    const records = await this.readAll<DocumentRecord>(DOCUMENTS);
    return records
      .map(({ data: _data, extraPages, ...rest }) => ({ ...rest, extraPageCount: extraPages.length }))
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  getDocument(key: string): Promise<DocumentRecord | undefined> {
    return this.read<DocumentRecord>(DOCUMENTS, key);
  }

  /** Adds a file, or returns the existing record when the same file was added before. */
  async addFile(file: FileLike): Promise<{ record: DocumentRecord; created: boolean }> {
    const key = documentKeyForFile(file);
    const existing = await this.getDocument(key);
    if (existing) return { record: existing, created: false };
    const now = this.now();
    const record: DocumentRecord = {
      key,
      name: file.name,
      kind: "file",
      type: file.type,
      size: file.size,
      data: await file.arrayBuffer(),
      extraPages: [],
      deletedPageIds: [],
      createdAt: now,
      updatedAt: now,
    };
    await this.write(DOCUMENTS, record);
    return { record, created: true };
  }

  /** A document built from pasted images only. */
  async addBoard(name: string): Promise<DocumentRecord> {
    const now = this.now();
    const record: DocumentRecord = {
      key: `board:${now.toString(36)}:${Math.random().toString(36).slice(2, 8)}`,
      name,
      kind: "board",
      type: "",
      size: 0,
      extraPages: [],
      deletedPageIds: [],
      createdAt: now,
      updatedAt: now,
    };
    await this.write(DOCUMENTS, record);
    return record;
  }

  async updateDocument(key: string, patch: Partial<Pick<DocumentRecord, "name" | "thumbnail" | "pageCount" | "share">>) {
    const record = await this.requireDocument(key);
    const next = { ...record, ...patch, updatedAt: this.now() };
    if ("share" in patch && !patch.share) delete next.share;
    await this.write(DOCUMENTS, next);
    return next;
  }

  /**
   * Appends an image page. `firstFreePageId` is the next page number after
   * the pages rendered from the main file (PDF page count, or 1 for an image).
   */
  async appendPage(key: string, file: FileLike, firstFreePageId: number): Promise<ExtraPage> {
    const record = await this.requireDocument(key);
    const used = new Set([...record.extraPages.map((page) => Number(page.pageId))]);
    let pageNumber = Math.max(1, firstFreePageId, ...[...used].map((id) => id + 1));
    while (used.has(pageNumber)) pageNumber += 1;
    const page: ExtraPage = {
      pageId: String(pageNumber),
      name: file.name || "pasted-image.png",
      type: file.type || "image/png",
      data: await file.arrayBuffer(),
    };
    await this.write(DOCUMENTS, { ...record, extraPages: [...record.extraPages, page], updatedAt: this.now() });
    return page;
  }

  async deletePage(key: string, pageId: string): Promise<void> {
    const record = await this.requireDocument(key);
    const id = String(pageId);
    const isExtra = record.extraPages.some((page) => page.pageId === id);
    await this.write(DOCUMENTS, {
      ...record,
      extraPages: record.extraPages.filter((page) => page.pageId !== id),
      deletedPageIds: isExtra ? record.deletedPageIds : [...new Set([...record.deletedPageIds, id])],
      updatedAt: this.now(),
    });
    const annotations = await this.getAnnotations(key);
    if (annotations.some((annotation) => annotation.pageId === id)) {
      await this.saveAnnotations(
        key,
        annotations.filter((annotation) => annotation.pageId !== id),
      );
    }
  }

  async deleteDocument(key: string): Promise<void> {
    await this.transaction([DOCUMENTS, ANNOTATIONS], "readwrite", (stores) => {
      stores[DOCUMENTS]!.delete(key);
      stores[ANNOTATIONS]!.delete(key);
    });
  }

  async getAnnotations(key: string): Promise<Annotation[]> {
    const record = await this.read<AnnotationRecord>(ANNOTATIONS, key);
    if (!record || !Array.isArray(record.annotations)) return [];
    return record.annotations.map(parseAnnotation).filter((item): item is Annotation => item !== null);
  }

  async saveAnnotations(key: string, annotations: readonly Annotation[]): Promise<void> {
    const record: AnnotationRecord = { docKey: key, annotations: [...annotations], savedAt: this.now() };
    await this.write(ANNOTATIONS, record);
  }

  /** Inserts documents whose key is not in the library yet. Existing ones are never overwritten. */
  async importDocuments(entries: { record: DocumentRecord; annotations: Annotation[] }[]): Promise<number> {
    let imported = 0;
    for (const entry of entries) {
      if (await this.getDocument(entry.record.key)) continue;
      await this.transaction([DOCUMENTS, ANNOTATIONS], "readwrite", (stores) => {
        stores[DOCUMENTS]!.put(entry.record);
        stores[ANNOTATIONS]!.put({ docKey: entry.record.key, annotations: entry.annotations, savedAt: this.now() });
      });
      imported += 1;
    }
    return imported;
  }

  private async requireDocument(key: string): Promise<DocumentRecord> {
    const record = await this.getDocument(key);
    if (!record) throw new Error(`Document not found: ${key}`);
    return record;
  }

  private read<T>(storeName: string, key: string): Promise<T | undefined> {
    return this.transaction([storeName], "readonly", (stores) => stores[storeName]!.get(key)).then(
      (request) => request.result as T | undefined,
    );
  }

  private readAll<T>(storeName: string): Promise<T[]> {
    return this.transaction([storeName], "readonly", (stores) => stores[storeName]!.getAll()).then(
      (request) => request.result as T[],
    );
  }

  private async write(storeName: string, value: unknown): Promise<void> {
    await this.transaction([storeName], "readwrite", (stores) => {
      stores[storeName]!.put(value);
    });
  }

  private transaction<R>(
    storeNames: string[],
    mode: IDBTransactionMode,
    body: (stores: Record<string, IDBObjectStore>) => R,
  ): Promise<R> {
    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction(storeNames, mode);
      const stores = Object.fromEntries(storeNames.map((name) => [name, transaction.objectStore(name)]));
      let result: R;
      try {
        result = body(stores);
      } catch (error) {
        transaction.abort();
        reject(error);
        return;
      }
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error ?? new Error("Transaction aborted"));
    });
  }
}

function openDatabase(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(DOCUMENTS)) db.createObjectStore(DOCUMENTS, { keyPath: "key" });
      if (!db.objectStoreNames.contains(ANNOTATIONS)) db.createObjectStore(ANNOTATIONS, { keyPath: "docKey" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/* ------------------------------------------------------------------ */
/* Legacy migration                                                    */
/* ------------------------------------------------------------------ */

export const LEGACY_DATABASE_NAME = "pointking.files";
const LEGACY_STORE = "documents";
const LEGACY_CATALOG_KEY = "pointking.documents";
const LEGACY_ANNOTATION_PREFIX = "pointking.annotations.";
export const MIGRATION_FLAG_KEY = "pointking2.legacyMigratedAt";

export interface MigrationResult {
  skipped: boolean;
  documents: number;
  annotations: number;
}

/**
 * Copies documents and annotations from the legacy app into the library.
 * Only works when the new app runs on the same origin as the old one,
 * because browser storage is per origin. Safe to run more than once.
 */
export async function migrateLegacyData(
  library: Library,
  options: { indexedDB?: IDBFactory; storage?: KeyValueStorage | null; force?: boolean } = {},
): Promise<MigrationResult> {
  const storage = options.storage === undefined ? safeLocalStorage() : options.storage;
  if (!options.force && storage?.getItem(MIGRATION_FLAG_KEY)) return { skipped: true, documents: 0, annotations: 0 };

  const factory = options.indexedDB ?? globalThis.indexedDB;
  const legacyRecords = factory ? await readLegacyRecords(factory) : [];
  const catalog = readLegacyCatalog(storage);

  const annotationsByKey = new Map<string, unknown[]>();
  for (const record of legacyRecords) {
    if (record.type === "annotations" && typeof record.key === "string" && record.key.startsWith("annotations:")) {
      annotationsByKey.set(record.key.slice("annotations:".length), Array.isArray(record.annotations) ? record.annotations : []);
    }
  }

  const entries: { record: DocumentRecord; annotations: Annotation[] }[] = [];
  let annotationCount = 0;
  for (const raw of legacyRecords) {
    if (raw.type === "annotations") continue;
    const record = await legacyToDocument(raw, catalog.get(String(raw.key)));
    if (!record) continue;
    const legacyAnnotations =
      annotationsByKey.get(record.key) ?? parseJsonArray(storage?.getItem(`${LEGACY_ANNOTATION_PREFIX}${record.key}`));
    const annotations = fromLegacyAnnotations(legacyAnnotations);
    annotationCount += annotations.length;
    entries.push({ record, annotations });
  }

  const documents = await library.importDocuments(entries);
  try {
    storage?.setItem(MIGRATION_FLAG_KEY, String(Date.now()));
  } catch {
    // Storage can be full or blocked; the import itself is idempotent.
  }
  return { skipped: false, documents, annotations: documents ? annotationCount : 0 };
}

type LegacyRecord = Record<string, unknown>;

async function legacyToDocument(raw: LegacyRecord, catalogEntry: LegacyRecord | undefined): Promise<DocumentRecord | null> {
  const key = typeof raw.key === "string" ? raw.key : "";
  if (!key) return null;
  const kind: DocumentKind = raw.kind === "blank" ? "board" : "file";
  const data = await toArrayBuffer(raw.buffer ?? raw.file);
  if (kind === "file" && !data) return null;

  const extraPages: ExtraPage[] = [];
  for (const page of Array.isArray(raw.extraPages) ? (raw.extraPages as LegacyRecord[]) : []) {
    const pageData = await toArrayBuffer(page?.buffer);
    if (!pageData) continue;
    extraPages.push({
      pageId: String(page.pageId),
      name: typeof page.name === "string" ? page.name : "pasted-image.png",
      type: typeof page.type === "string" && page.type ? page.type : "image/png",
      data: pageData,
    });
  }
  if (kind === "board" && extraPages.length === 0) return null;

  const createdAt = positive(catalogEntry?.createdAt) ?? positive(raw.createdAt) ?? positive(raw.savedAt) ?? Date.now();
  const record: DocumentRecord = {
    key,
    name: String(catalogEntry?.name ?? raw.name ?? "document"),
    kind,
    type: kind === "board" ? "" : String(raw.type ?? ""),
    size: Number(raw.size) || data?.byteLength || 0,
    extraPages,
    deletedPageIds: Array.isArray(raw.deletedPageIds) ? raw.deletedPageIds.map(String) : [],
    createdAt,
    updatedAt: Math.max(createdAt, positive(catalogEntry?.updatedAt) ?? positive(raw.savedAt) ?? createdAt),
  };
  if (data) record.data = data;
  if (typeof catalogEntry?.thumbnail === "string") record.thumbnail = catalogEntry.thumbnail;
  return record;
}

function readLegacyRecords(factory: IDBFactory): Promise<LegacyRecord[]> {
  return new Promise((resolve) => {
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(LEGACY_DATABASE_NAME);
    } catch {
      resolve([]);
      return;
    }
    // A brand-new database means there is no legacy data: abort instead of creating it.
    request.onupgradeneeded = () => request.transaction?.abort();
    request.onerror = () => resolve([]);
    request.onblocked = () => resolve([]);
    request.onsuccess = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(LEGACY_STORE)) {
        db.close();
        resolve([]);
        return;
      }
      const getAll = db.transaction(LEGACY_STORE, "readonly").objectStore(LEGACY_STORE).getAll();
      getAll.onsuccess = () => {
        db.close();
        resolve((getAll.result as LegacyRecord[]) ?? []);
      };
      getAll.onerror = () => {
        db.close();
        resolve([]);
      };
    };
  });
}

function readLegacyCatalog(storage: KeyValueStorage | null): Map<string, LegacyRecord> {
  const entries = parseJsonArray(storage?.getItem(LEGACY_CATALOG_KEY)) as LegacyRecord[];
  return new Map(entries.filter((entry) => entry && typeof entry.key === "string").map((entry) => [String(entry.key), entry]));
}

async function toArrayBuffer(value: unknown): Promise<ArrayBuffer | undefined> {
  if (value instanceof ArrayBuffer) return value;
  if (ArrayBuffer.isView(value)) {
    return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer;
  }
  if (value && typeof (value as Blob).arrayBuffer === "function") return (value as Blob).arrayBuffer();
  return undefined;
}

function parseJsonArray(text: string | null | undefined): unknown[] {
  if (!text) return [];
  try {
    const value = JSON.parse(text);
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function positive(value: unknown): number | null {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function safeLocalStorage(): KeyValueStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}
