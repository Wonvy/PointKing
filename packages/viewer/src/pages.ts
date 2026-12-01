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

export interface VideoPage extends PageBase {
  kind: "video";
  url: string;
  /** Seconds; may be refined once the full file is read. */
  duration: number;
}

export type PageSource = ImagePage | PdfPage | VideoPage;

export interface DocumentInput {
  type: string;
  name?: string;
  data?: ArrayBuffer;
  extraPages: { pageId: string; type: string; data: ArrayBuffer }[];
  deletedPageIds: string[];
  onProgress?: (done: number, total: number) => void;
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
  let totalPages = input.extraPages.length;
  let donePages = 0;

  try {
    if (input.data) {
      const family = fileFamily(input.type, input.name);
      if (family === "pdf") {
        // pdf.js transfers the buffer to its worker, so hand it a copy.
        pdf = await pdfjs.getDocument({ data: new Uint8Array(input.data.slice(0)) }).promise;
        mainPageCount = pdf.numPages;
        let pdfPagesToLoad = 0;
        for (let number = 1; number <= pdf.numPages; number += 1) {
          if (!deleted.has(String(number))) pdfPagesToLoad += 1;
        }
        totalPages = pdfPagesToLoad + input.extraPages.length;
        if (totalPages > 0) input.onProgress?.(0, totalPages);
        for (let number = 1; number <= pdf.numPages; number += 1) {
          if (deleted.has(String(number))) continue;
          const page = await pdf.getPage(number);
          const viewport = page.getViewport({ scale: 1 });
          pages.push({ kind: "pdf", id: String(number), width: viewport.width, height: viewport.height, page, extra: false });
          donePages += 1;
          input.onProgress?.(donePages, totalPages);
        }
      } else if (family === "image") {
        mainPageCount = 1;
        totalPages = (deleted.has("1") ? 0 : 1) + input.extraPages.length;
        if (totalPages > 0) input.onProgress?.(0, totalPages);
        if (!deleted.has("1")) {
          const url = URL.createObjectURL(new Blob([input.data], { type: input.type || "image/png" }));
          urls.push(url);
          const size = await imageSize(url);
          pages.push({ kind: "image", id: "1", ...size, url, extra: false });
          donePages += 1;
          input.onProgress?.(donePages, totalPages);
        }
      } else if (family === "video") {
        mainPageCount = 1;
        totalPages = (deleted.has("1") ? 0 : 1) + input.extraPages.length;
        if (totalPages > 0) input.onProgress?.(0, totalPages);
        if (!deleted.has("1")) {
          const url = URL.createObjectURL(new Blob([input.data], { type: input.type || "video/mp4" }));
          urls.push(url);
          const meta = await videoMetadata(url).catch(() => {
            throw new UnsupportedFileError(input.type);
          });
          pages.push({ kind: "video", id: "1", ...meta, url, extra: false });
          donePages += 1;
          input.onProgress?.(donePages, totalPages);
        }
      } else {
        throw new UnsupportedFileError(input.type);
      }
    } else if (totalPages > 0) {
      input.onProgress?.(0, totalPages);
    }

    for (const extra of input.extraPages) {
      const url = URL.createObjectURL(new Blob([extra.data], { type: extra.type || "image/png" }));
      urls.push(url);
      const size = await imageSize(url);
      pages.push({ kind: "image", id: String(extra.pageId), ...size, url, extra: true });
      donePages += 1;
      input.onProgress?.(donePages, totalPages);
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

function videoMetadata(url: string): Promise<{ width: number; height: number; duration: number }> {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    const cleanup = () => {
      video.removeAttribute("src");
      video.load();
    };
    video.onloadedmetadata = () => {
      const result = {
        width: video.videoWidth || 1280,
        height: video.videoHeight || 720,
        duration: Number.isFinite(video.duration) ? video.duration : 0,
      };
      cleanup();
      resolve(result);
    };
    video.onerror = () => {
      cleanup();
      reject(new Error("Video could not be decoded"));
    };
    video.src = url;
  });
}

/**
 * Grabs one frame of a video as a JPEG data URL, optionally cropped to a
 * region given in percent of the frame. Uses its own hidden <video> element
 * so it never disturbs playback.
 */
export function captureVideoFrame(
  url: string,
  time: number,
  options: { maxSize?: number; region?: { x: number; y: number; width: number; height: number } } = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    video.preload = "auto";
    video.muted = true;
    video.playsInline = true;
    const done = (value: string | Error) => {
      video.removeAttribute("src");
      video.load();
      if (value instanceof Error) reject(value);
      else resolve(value);
    };
    video.onloadeddata = () => {
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      video.currentTime = Math.min(Math.max(0, time), Math.max(0, duration - 0.05));
    };
    video.onseeked = () => {
      try {
        done(drawToDataUrl(video, video.videoWidth, video.videoHeight, options.maxSize ?? 240, options.region));
      } catch (error) {
        done(error as Error);
      }
    };
    video.onerror = () => done(new Error("Video frame could not be read"));
    video.src = url;
  });
}

function drawToDataUrl(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  maxSize: number,
  region?: { x: number; y: number; width: number; height: number },
): string {
  const crop = region ?? { x: 0, y: 0, width: 100, height: 100 };
  const sx = (crop.x / 100) * sourceWidth;
  const sy = (crop.y / 100) * sourceHeight;
  const sw = Math.max(1, (crop.width / 100) * sourceWidth);
  const sh = Math.max(1, (crop.height / 100) * sourceHeight);
  const scale = Math.min(maxSize / sw, maxSize / sh, 1);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(sw * scale));
  canvas.height = Math.max(1, Math.round(sh * scale));
  const context = canvas.getContext("2d");
  if (!context) return "";
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.8);
}

/**
 * Crops an area of a still page (image or rendered PDF canvas) to a JPEG
 * data URL. `region` is in page percent.
 */
export async function captureRegion(
  source: PageSource,
  region: { x: number; y: number; width: number; height: number },
  options: { maxSize?: number; pdfCanvas?: HTMLCanvasElement | null; time?: number } = {},
): Promise<string> {
  const maxSize = options.maxSize ?? 160;
  if (source.kind === "video") return captureVideoFrame(source.url, options.time ?? 0, { maxSize, region });
  if (source.kind === "image") {
    const image = new Image();
    image.src = source.url;
    await image.decode();
    return drawToDataUrl(image, image.naturalWidth, image.naturalHeight, maxSize, region);
  }
  const canvas = options.pdfCanvas;
  if (canvas && canvas.width > 0) return drawToDataUrl(canvas, canvas.width, canvas.height, maxSize, region);
  // Not on screen yet: render the page off-screen at a modest scale.
  const viewport = source.page.getViewport({ scale: 1.5 });
  const offscreen = document.createElement("canvas");
  offscreen.width = Math.floor(viewport.width);
  offscreen.height = Math.floor(viewport.height);
  await source.page.render({ canvas: offscreen, viewport }).promise;
  return drawToDataUrl(offscreen, offscreen.width, offscreen.height, maxSize, region);
}

/**
 * Peak amplitudes (0–1) of a media file's audio track, in `bins` buckets
 * across `duration` seconds. Empty when the file has no decodable audio.
 */
export async function audioPeaks(data: ArrayBuffer, bins: number, duration?: number): Promise<number[]> {
  const AudioContextClass =
    globalThis.AudioContext ?? (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextClass) return [];
  const context = new AudioContextClass();
  try {
    const buffer = await context.decodeAudioData(data.slice(0));
    const channel = buffer.getChannelData(0);
    const rate = buffer.sampleRate || 44100;
    const span = Math.max(0.001, duration && duration > 0 ? duration : buffer.duration);
    const peaks: number[] = [];
    for (let index = 0; index < bins; index += 1) {
      const start = Math.floor((index / bins) * span * rate);
      const end = Math.min(channel.length, Math.floor(((index + 1) / bins) * span * rate));
      let max = 0;
      for (let sample = start; sample < end; sample += 1) {
        const value = Math.abs(channel[sample] ?? 0);
        if (value > max) max = value;
      }
      peaks.push(max);
    }
    const loudest = Math.max(0.001, ...peaks);
    return peaks.map((value) => value / loudest);
  } catch {
    return [];
  } finally {
    void context.close?.();
  }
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

/** Renders a PDF page into a new, detached canvas. */
export async function renderPdfToCanvas(page: PDFPageProxy, scale = 1.5): Promise<HTMLCanvasElement> {
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  await page.render({ canvas, viewport }).promise;
  return canvas;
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
  if (source.kind === "video") {
    return captureVideoFrame(source.url, Math.min(0.5, source.duration / 2), { maxSize });
  }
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

/** "01:05.3" (or "1:02:05.3" past an hour), like the legacy player. */
export function formatVideoTime(seconds: number): string {
  // Count in tenths first: 1.4 * 10 is 13.999…, which would show as 1.3.
  const tenths = Math.floor(Math.max(0, Number(seconds) || 0) * 10 + 1e-6);
  const total = Math.floor(tenths / 10);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const tenth = tenths % 10;
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${hours ? `${hours}:${pad(minutes)}` : pad(minutes)}:${pad(secs)}.${tenth}`;
}
