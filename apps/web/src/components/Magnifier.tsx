import { useEffect, useRef } from "react";
import { setMagnifierScale, useApp } from "../store";

const SIZE = 180;

type Media = HTMLImageElement | HTMLCanvasElement | HTMLVideoElement;

function sourceSize(media: Media): { width: number; height: number } {
  if (media instanceof HTMLImageElement) return { width: media.naturalWidth, height: media.naturalHeight };
  if (media instanceof HTMLVideoElement) return { width: media.videoWidth, height: media.videoHeight };
  return { width: media.width, height: media.height };
}

/**
 * Round lens beside the pointer. "2x" means twice the size currently shown on
 * screen, whatever the canvas zoom is.
 */
export function Magnifier() {
  const lens = useApp((state) => state.lens);
  const scale = useApp((state) => state.magnifierScale);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!lens || !canvas) return;
    const page = document.querySelector<HTMLElement>(`[data-page-id="${CSS.escape(lens.pageId)}"]`);
    const media = page?.querySelector<Media>(".page-media");
    const context = canvas.getContext("2d");
    if (!page || !media || !context) return;
    const { width: sourceWidth, height: sourceHeight } = sourceSize(media);
    if (!sourceWidth || !sourceHeight) return;

    const ratio = globalThis.devicePixelRatio || 1;
    canvas.width = SIZE * ratio;
    canvas.height = SIZE * ratio;
    const rect = page.getBoundingClientRect();
    const screenPerSource = rect.width / sourceWidth;
    const sample = SIZE / (scale * screenPerSource);
    const centerX = ((lens.x - rect.left) / rect.width) * sourceWidth;
    const centerY = ((lens.y - rect.top) / rect.height) * sourceHeight;
    const left = centerX - sample / 2;
    const top = centerY - sample / 2;
    const sx = Math.max(0, left);
    const sy = Math.max(0, top);
    const sw = Math.min(sourceWidth, left + sample) - sx;
    const sh = Math.min(sourceHeight, top + sample) - sy;
    const toLens = canvas.width / sample;

    context.fillStyle = getComputedStyle(canvas).backgroundColor || "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    if (sw > 0 && sh > 0) {
      context.drawImage(media, sx, sy, sw, sh, (sx - left) * toLens, (sy - top) * toLens, sw * toLens, sh * toLens);
    }
  }, [lens, scale]);

  // 1–4 and +/- change the zoom while the lens is showing.
  useEffect(() => {
    if (!lens) return;
    const onKey = (event: KeyboardEvent) => {
      const current = useApp.getState().magnifierScale;
      if (/^[1-4]$/.test(event.key)) setMagnifierScale(Number(event.key));
      else if (event.key === "+" || event.key === "=") setMagnifierScale(current + 1);
      else if (event.key === "-") setMagnifierScale(current - 1);
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [lens]);

  if (!lens) return null;
  const left = Math.min(globalThis.innerWidth - SIZE - 12, lens.x + 20);
  const top = Math.max(12, lens.y - SIZE - 20);
  return (
    <div className="lens" style={{ left, top, width: SIZE, height: SIZE }} aria-hidden="true">
      <canvas ref={canvasRef} />
      <span className="lens-cross" />
      <span className="lens-scale">{scale}x</span>
    </div>
  );
}
