/**
 * Small crops of annotated regions for the annotation list. Generated one at
 * a time (video frames need seeking) and cached for the session.
 */
import type { Annotation } from "@shibamark/annotate";
import { type PageSource, captureRegion, renderPdfToCanvas } from "@shibamark/viewer";

const cache = new Map<string, string>();
const pending = new Map<string, Promise<string>>();
let queue: Promise<unknown> = Promise.resolve();
/** One off-screen render per PDF page, shared by all crops on that page. */
const pdfCanvases = new WeakMap<object, Promise<HTMLCanvasElement>>();

function pdfCanvasFor(page: Extract<PageSource, { kind: "pdf" }>): Promise<HTMLCanvasElement> {
  let canvas = pdfCanvases.get(page.page);
  if (!canvas) {
    canvas = renderPdfToCanvas(page.page, 1.5);
    pdfCanvases.set(page.page, canvas);
  }
  return canvas;
}

/** Side of the square shown around a point annotation, in page width percent. */
const POINT_REGION = 22;
/** Extra margin around boxes so the crop shows some context. */
const BOX_PADDING = 2;

export function regionKey(docKey: string, annotation: Annotation): string {
  return [docKey, annotation.id, JSON.stringify(annotation.shape), annotation.videoTime ?? ""].join("|");
}

export function cachedRegion(docKey: string, annotation: Annotation): string | undefined {
  return cache.get(regionKey(docKey, annotation));
}

export function regionFor(annotation: Annotation, page: Pick<PageSource, "width" | "height">) {
  const shape = annotation.shape;
  if (shape.type === "rect") {
    const x = Math.max(0, shape.x - BOX_PADDING);
    const y = Math.max(0, shape.y - BOX_PADDING * (page.width / page.height));
    return {
      x,
      y,
      width: Math.min(100 - x, shape.width + BOX_PADDING * 2),
      height: Math.min(100 - y, shape.height + BOX_PADDING * 2 * (page.width / page.height)),
    };
  }
  const width = POINT_REGION;
  const height = Math.min(100, POINT_REGION * (page.width / page.height));
  return {
    x: Math.min(100 - width, Math.max(0, shape.x - width / 2)),
    y: Math.min(100 - height, Math.max(0, shape.y - height / 2)),
    width,
    height,
  };
}

export function requestRegion(docKey: string, annotation: Annotation, page: PageSource): Promise<string> {
  const key = regionKey(docKey, annotation);
  const hit = cache.get(key);
  if (hit) return Promise.resolve(hit);
  const inFlight = pending.get(key);
  if (inFlight) return inFlight;

  const job = queue.then(async () => {
    // Never read the on-screen PDF canvas: it may still be mid-render.
    const canvas = page.kind === "pdf" ? await pdfCanvasFor(page) : null;
    return captureRegion(page, regionFor(annotation, page), {
      maxSize: 240,
      pdfCanvas: canvas,
      ...(annotation.videoTime === undefined ? {} : { time: annotation.videoTime }),
    });
  });
  queue = job.catch(() => undefined);
  pending.set(key, job);
  job
    .then((url) => {
      if (url) cache.set(key, url);
    })
    .catch(() => undefined)
    .finally(() => pending.delete(key));
  return job;
}
