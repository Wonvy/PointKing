/**
 * Turns a stored document (main file + pasted pages) into a list of pages the
 * canvas can lay out. Page ids follow the legacy scheme: "1", "2", … so
 * annotations saved by the old app land on the same pages.
 */
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";

interface PageBase {
  id: string;
  /** Intrinsic size in CSS pixels at 100%. */
  width: number;
  height: number;
  /** True for images pasted onto the document after it was opened. */
  extra: boolean;
}

export interface ImagePage extends PageBase {
  kind: "image";
  url: string;
}

export interface PdfPage extends PageBase {
  kind: "pdf";
  page: PDFPageProxy;
}

export type PageSource = ImagePage | PdfPage;

export interface DocumentInput {
  type: string;
  name?: string;
  data?: ArrayBuffer;
  extraPages: { pageId: string; type: string; data: ArrayBuffer }[];
  deletedPageIds: string[];
}

export interface LoadedDocument {
  pages: PageSource[];
  /** Page count of the main file; pasted pages are numbered after it. */
  mainPageCount: number;
  dispose(): void;
}

export class UnsupportedFileError extends Error {
  constructor(public readonly fileType: string) {
    super(`Unsupported file type: ${fileType || "unknown"}`);
  }
}

export function configurePdfWorker(workerUrl: string): void {
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
}

export type FileFamily = "pdf" | "image" | "video" | "unknown";

export function fileFamily(type: string, name = ""): FileFamily {
  const lower = name.toLowerCase();
  if (type === "application/pdf" || lower.endsWith(".pdf")) return "pdf";
  if (type.startsWith("image/") || /\.(png|jpe?g|webp|gif)$/.test(lower)) return "image";
  if (type.startsWith("video/") || lower.endsWith(".mp4")) return "video";
  return "unknown";
}

export async function loadDocument(input: DocumentInput): Promise<LoadedDocument> {
  const urls: string[] = [];
  let pdf: PDFDocumentProxy | null = null;
  const deleted = new Set(input.deletedPageIds.map(String));
  const pages: PageSource[] = [];
  let mainPageCount = 0;

  try {
    if (input.data) {
      const family = fileFamily(input.type, input.name);
      if (family === "pdf") {
        // pdf.js transfers the buffer to its worker, so hand it a copy.
        pdf = await pdfjs.getDocument({ data: new Uint8Array(input.data.slice(0)) }).promise;
        mainPageCount = pdf.numPages;
        for (let number = 1; number <= pdf.numPages; number += 1) {
          if (deleted.has(String(number))) continue;
          const page = await pdf.getPage(number);
          const viewport = page.getViewport({ scale: 1 });
          pages.push({ kind: "pdf", id: String(number), width: viewport.width, height: viewport.height, page, extra: false });
        }
      } else if (family === "image") {
        mainPageCount = 1;
        if (!deleted.has("1")) {
          const url = URL.createObjectURL(new Blob([input.data], { type: input.type || "image/png" }));
          urls.push(url);
          const size = await imageSize(url);
          pages.push({ kind: "image", id: "1", ...size, url, extra: false });
        }
      } else {
        throw new UnsupportedFileError(input.type);
      }
    }

    for (const extra of input.extraPages) {
      const url = URL.createObjectURL(new Blob([extra.data], { type: extra.type || "image/png" }));
      urls.push(url);
      const size = await imageSize(url);
      pages.push({ kind: "image", id: String(extra.pageId), ...size, url, extra: true });
    }
  } catch (error) {
    urls.forEach((url) => URL.revokeObjectURL(url));
    void pdf?.loadingTask.destroy();
    throw error;
  }

  pages.sort((a, b) => Number(a.id) - Number(b.id));
  return {
    pages,
    mainPageCount,
    dispose() {
      urls.forEach((url) => URL.revokeObjectURL(url));
      void pdf?.loadingTask.destroy();
    },
  };
}

function imageSize(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth || 1, height: image.naturalHeight || 1 });
    image.onerror = () => reject(new Error("Image could not be decoded"));
    image.src = url;
  });
}

/** Largest canvas we are willing to allocate for one page (pixels). */
const MAX_CANVAS_PIXELS = 16_000_000;

/**
 * Renders a PDF page into `canvas` so it looks sharp when shown `cssWidth`
 * pixels wide at `zoom`. Returns the render task so callers can cancel it.
 */
export function renderPdfPage(page: PDFPageProxy, canvas: HTMLCanvasElement, cssWidth: number, zoom = 1): RenderTask {
  const base = page.getViewport({ scale: 1 });
  const ratio = globalThis.devicePixelRatio || 1;
  let scale = (cssWidth * ratio * Math.min(Math.max(zoom, 1), 3)) / base.width;
  const pixels = base.width * base.height * scale * scale;
  if (pixels > MAX_CANVAS_PIXELS) scale *= Math.sqrt(MAX_CANVAS_PIXELS / pixels);
  const viewport = page.getViewport({ scale });
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  return page.render({ canvas, viewport });
}

/** Small JPEG preview of a page for the file list. */
export async function createThumbnail(source: PageSource, maxSize = 240): Promise<string> {
  const scale = Math.min(maxSize / source.width, maxSize / source.height, 1);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(source.width * scale));
  canvas.height = Math.max(1, Math.round(source.height * scale));
  const context = canvas.getContext("2d");
  if (!context) return "";
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  if (source.kind === "pdf") {
    const viewport = source.page.getViewport({ scale: canvas.width / source.width });
    await source.page.render({ canvas, viewport }).promise;
  } else {
    const image = new Image();
    image.src = source.url;
    await image.decode();
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
  }
  return canvas.toDataURL("image/jpeg", 0.78);
}
