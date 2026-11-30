import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { createAnnotation } from "@pointking/annotate";
import { LEGACY_DATABASE_NAME, Library, MIGRATION_FLAG_KEY, type KeyValueStorage, migrateLegacyData } from "./index";

function fakeFile(name: string, bytes: number[], type: string, lastModified = 1) {
  const data = new Uint8Array(bytes);
  return {
    name,
    type,
    size: data.byteLength,
    lastModified,
    arrayBuffer: async () => data.buffer.slice(0) as ArrayBuffer,
  };
}

function memoryStorage(initial: Record<string, string> = {}): KeyValueStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
  };
}

let clock = 1000;
const tick = () => (clock += 10);

describe("Library", () => {
  it("adds a file once and reopens it by the same key", async () => {
    const library = await Library.open({ indexedDB: new IDBFactory(), now: tick });
    const first = await library.addFile(fakeFile("poster.png", [1, 2, 3], "image/png"));
    const second = await library.addFile(fakeFile("poster.png", [1, 2, 3], "image/png"));
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.record.key).toBe("poster.png:3:1");
    expect(new Uint8Array(second.record.data!)).toEqual(new Uint8Array([1, 2, 3]));
    expect((await library.listDocuments()).map((doc) => doc.key)).toEqual(["poster.png:3:1"]);
  });

  it("stores annotations per document and drops them with the document", async () => {
    const library = await Library.open({ indexedDB: new IDBFactory(), now: tick });
    const { record } = await library.addFile(fakeFile("a.pdf", [9], "application/pdf"));
    const annotation = createAnnotation({ pageId: "1", shape: { type: "point", x: 5, y: 5 }, text: "hi", now: 7 });
    await library.saveAnnotations(record.key, [annotation]);
    expect(await library.getAnnotations(record.key)).toEqual([annotation]);
    await library.deleteDocument(record.key);
    expect(await library.getAnnotations(record.key)).toEqual([]);
    expect(await library.listDocuments()).toEqual([]);
  });

  it("numbers appended pages after the main file and removes their annotations on delete", async () => {
    const library = await Library.open({ indexedDB: new IDBFactory(), now: tick });
    const { record } = await library.addFile(fakeFile("deck.pdf", [1], "application/pdf"));
    const a = await library.appendPage(record.key, fakeFile("shot.png", [2], "image/png"), 4);
    const b = await library.appendPage(record.key, fakeFile("shot2.png", [3], "image/png"), 4);
    expect([a.pageId, b.pageId]).toEqual(["4", "5"]);

    await library.saveAnnotations(record.key, [
      createAnnotation({ pageId: "4", shape: { type: "point", x: 1, y: 1 }, text: "on extra page" }),
      createAnnotation({ pageId: "2", shape: { type: "point", x: 1, y: 1 }, text: "on pdf page" }),
    ]);
    await library.deletePage(record.key, "4");
    await library.deletePage(record.key, "2");
    const updated = await library.getDocument(record.key);
    expect(updated?.extraPages.map((page) => page.pageId)).toEqual(["5"]);
    expect(updated?.deletedPageIds).toEqual(["2"]);
    expect(await library.getAnnotations(record.key)).toEqual([]);
  });
});

describe("migrateLegacyData", () => {
  async function seedLegacy(factory: IDBFactory, records: unknown[]) {
    await new Promise<void>((resolve, reject) => {
      const request = factory.open(LEGACY_DATABASE_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore("documents", { keyPath: "key" });
      request.onsuccess = () => {
        const db = request.result;
        const transaction = db.transaction("documents", "readwrite");
        for (const record of records) transaction.objectStore("documents").put(record);
        transaction.oncomplete = () => {
          db.close();
          resolve();
        };
        transaction.onerror = () => reject(transaction.error);
      };
      request.onerror = () => reject(request.error);
    });
  }

  it("imports legacy files, boards and annotations once", async () => {
    const factory = new IDBFactory();
    const pdfBytes = new Uint8Array([37, 80, 68, 70]).buffer;
    await seedLegacy(factory, [
      { key: "menu.pdf:4:5", kind: "file", buffer: pdfBytes, name: "menu.pdf", type: "application/pdf", size: 4, savedAt: 500, deletedPageIds: [3] },
      {
        key: "blank:1",
        kind: "blank",
        name: "新建画布",
        createdAt: 400,
        extraPages: [{ pageId: 1, buffer: new Uint8Array([1]).buffer, name: "paste.png", type: "image/png" }],
      },
      { key: "blank:empty", kind: "blank", name: "空画布", extraPages: [] },
      {
        key: "annotations:menu.pdf:4:5",
        type: "annotations",
        annotations: [
          { id: "m1", type: "mark", pageId: 1, x: 10, y: 10, width: 20, height: 5, text: "¥28 → ¥26", intent: "editText", createdAt: 600 },
          { id: "draft", type: "text", pageId: 1, x: 1, y: 1, text: "", draft: true },
        ],
      },
    ]);
    const storage = memoryStorage({
      "pointking.documents": JSON.stringify([{ key: "menu.pdf:4:5", name: "门店菜单.pdf", createdAt: 300, thumbnail: "data:image/jpeg;base64,AA" }]),
      "pointking.annotations.blank:1": JSON.stringify([
        { id: "b1", type: "text", pageId: 1, x: 50, y: 50, text: "这里加个logo", intent: "suggestion", createdAt: 700 },
      ]),
    });

    const library = await Library.open({ indexedDB: factory, now: tick });
    const result = await migrateLegacyData(library, { indexedDB: factory, storage });
    expect(result).toEqual({ skipped: false, documents: 2, annotations: 2 });

    const menu = await library.getDocument("menu.pdf:4:5");
    expect(menu).toMatchObject({ name: "门店菜单.pdf", kind: "file", createdAt: 300, deletedPageIds: ["3"], thumbnail: "data:image/jpeg;base64,AA" });
    expect(new Uint8Array(menu!.data!)).toEqual(new Uint8Array([37, 80, 68, 70]));
    expect(await library.getAnnotations("menu.pdf:4:5")).toMatchObject([{ id: "m1", kind: "edit", edit: { from: "¥28", to: "¥26" } }]);

    const board = await library.getDocument("blank:1");
    expect(board).toMatchObject({ kind: "board", extraPages: [{ pageId: "1", name: "paste.png" }] });
    expect(await library.getAnnotations("blank:1")).toMatchObject([{ id: "b1", text: "这里加个logo" }]);
    expect(await library.getDocument("blank:empty")).toBeUndefined();
    expect(storage.data.has(MIGRATION_FLAG_KEY)).toBe(true);

    expect(await migrateLegacyData(library, { indexedDB: factory, storage })).toMatchObject({ skipped: true });
  });

  it("never overwrites documents the user already has in 2.0", async () => {
    const factory = new IDBFactory();
    await seedLegacy(factory, [
      { key: "a.png:1:1", kind: "file", buffer: new Uint8Array([1]).buffer, name: "a.png", type: "image/png", size: 1 },
      { key: "annotations:a.png:1:1", type: "annotations", annotations: [{ id: "old", type: "text", pageId: 1, x: 1, y: 1, text: "old" }] },
    ]);
    const library = await Library.open({ indexedDB: factory, now: tick });
    const { record } = await library.addFile(fakeFile("a.png", [1], "image/png"));
    const current = createAnnotation({ pageId: "1", shape: { type: "point", x: 2, y: 2 }, text: "new" });
    await library.saveAnnotations(record.key, [current]);

    const result = await migrateLegacyData(library, { indexedDB: factory, storage: memoryStorage(), force: true });
    expect(result.documents).toBe(0);
    expect(await library.getAnnotations(record.key)).toEqual([current]);
  });

  it("does nothing, and creates nothing, when there is no legacy database", async () => {
    const factory = new IDBFactory();
    const library = await Library.open({ indexedDB: factory, now: tick });
    expect(await migrateLegacyData(library, { indexedDB: factory, storage: memoryStorage() })).toEqual({
      skipped: false,
      documents: 0,
      annotations: 0,
    });
    const names = (await factory.databases()).map((db) => db.name);
    expect(names).not.toContain(LEGACY_DATABASE_NAME);
  });
});
