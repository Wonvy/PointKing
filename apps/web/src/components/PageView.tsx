import { type CSSProperties, memo, type ReactNode, useEffect, useRef } from "react";
import { X } from "lucide-react";
import { type PageSource, renderPdfPage, renderPdfTextLayer } from "@pointking/viewer";
import { deletePage } from "../actions";
import { attachVideo, detachVideo } from "../video";
import { PAGE_WIDTH, useT } from "../store";

interface Props {
  page: PageSource;
  zoom: number;
  pageCount: number;
  mountTextLayer?: boolean;
  children: ReactNode;
}

/** Re-render PDF pages only when the zoom crosses one of these steps. */
function zoomBucket(zoom: number): number {
  if (zoom <= 1.1) return 1;
  if (zoom <= 2.1) return 2;
  return 3;
}

export const PageView = memo(function PageView({ page, zoom, pageCount, mountTextLayer = false, children }: Props) {
  const t = useT();
  const height = (PAGE_WIDTH * page.height) / page.width;
  const style = { width: PAGE_WIDTH, height, ["--inv" as string]: 1 / zoom } as CSSProperties;
  return (
    <div className="page" data-page-id={page.id} data-media={page.kind} style={style}>
      <span className="crop" aria-hidden="true" />
      {page.kind === "image" ? (
        <img className="page-media" src={page.url} alt="" draggable={false} />
      ) : page.kind === "video" ? (
        <VideoMedia url={page.url} />
      ) : (
        <>
          <PdfCanvas page={page} bucket={zoomBucket(zoom)} />
          {mountTextLayer && <PdfTextLayer page={page} />}
        </>
      )}
      {children}
      <div className="page-tools">
        <span className="page-chip">{t("page", { n: page.id })}</span>
        {pageCount > 1 && (
          <button type="button" title={t("deletePage")} aria-label={t("deletePage")} onClick={() => void deletePage(page.id)}>
            <X size={12} />
          </button>
        )}
      </div>
    </div>
  );
});

function PdfCanvas({ page, bucket }: { page: Extract<PageSource, { kind: "pdf" }>; bucket: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const task = renderPdfPage(page.page, canvas, PAGE_WIDTH, bucket);
    task.promise.catch((error: { name?: string }) => {
      if (error?.name !== "RenderingCancelledException") console.error("PDF render failed", error);
    });
    return () => task.cancel();
  }, [page, bucket]);
  return <canvas ref={canvasRef} className="page-media" />;
}

function PdfTextLayer({ page }: { page: Extract<PageSource, { kind: "pdf" }> }) {
  const layerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const container = layerRef.current;
    if (!container) return;
    const task = renderPdfTextLayer(page.page, container, PAGE_WIDTH);
    task.promise.catch(() => {});
    return () => task.cancel();
  }, [page]);
  return <div ref={layerRef} className="pdf-text-layer textLayer" />;
}

function VideoMedia({ url }: { url: string }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    attachVideo(video);
    return () => detachVideo(video);
  }, [url]);
  return <video ref={videoRef} className="page-media" src={url} playsInline preload="auto" />;
}
