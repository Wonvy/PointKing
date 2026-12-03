import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { MessageSquarePlus, Pause, Play, SkipBack, SkipForward, Volume2, VolumeX, ZoomIn } from "lucide-react";
import { KIND_COLOR_VAR, cx } from "@shibamark/ui";
import { formatVideoTime } from "@shibamark/viewer";
import { addFrameComment, navigateVideoAnnotation, selectAnnotation } from "../actions";
import { useApp, useT } from "../store";
import { activeVideoAnnotationId, adjacentAnnotation, player, timedAnnotations } from "../video";

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

/** Player controls, timeline with annotation markers and audio waveform. */
export function VideoBar() {
  const t = useT();
  const playback = useApp((state) => state.playback);
  const annotations = useApp((state) => state.annotations);
  const timelineZoom = useApp((state) => state.timelineZoom);
  const [comment, setComment] = useState("");
  if (!playback) return null;

  const hasPrevious = adjacentAnnotation(annotations, playback.time, "previous") !== null;
  const hasNext = adjacentAnnotation(annotations, playback.time, "next") !== null;
  const silent = playback.muted || playback.volume === 0;

  return (
    <section className="video-bar" aria-label={t("timeline")} onPointerDown={(event) => event.stopPropagation()}>
      <div className="vb-row">
        <span className="vb-time">
          <b>{formatVideoTime(playback.time)}</b> / {formatVideoTime(playback.duration)}
        </span>
        <div className="vb-transport">
          <button
            type="button"
            className="icon-btn"
            title={t("prevAnnotation")}
            aria-label={t("prevAnnotation")}
            disabled={!hasPrevious}
            onClick={() => navigateVideoAnnotation("previous")}
          >
            <SkipBack size={15} />
          </button>
          <button
            type="button"
            className="vb-play"
            title={`${playback.paused ? t("videoPlay") : t("videoPause")} (Space)`}
            aria-label={playback.paused ? t("videoPlay") : t("videoPause")}
            onClick={() => player.toggle()}
          >
            {playback.paused ? <Play size={16} /> : <Pause size={16} />}
          </button>
          <button
            type="button"
            className="icon-btn"
            title={t("nextAnnotation")}
            aria-label={t("nextAnnotation")}
            disabled={!hasNext}
            onClick={() => navigateVideoAnnotation("next")}
          >
            <SkipForward size={15} />
          </button>
        </div>
        <form
          className="vb-comment"
          onSubmit={(event) => {
            event.preventDefault();
            addFrameComment(comment);
            setComment("");
          }}
        >
          <MessageSquarePlus size={15} />
          <input
            id="frame-comment"
            value={comment}
            placeholder={t("frameCommentPlaceholder")}
            aria-label={t("frameCommentPlaceholder")}
            onChange={(event) => setComment(event.target.value)}
            onFocus={() => player.pause()}
          />
          <button type="submit" className="btn sm" disabled={!comment.trim()}>
            {t("frameCommentAdd")}
          </button>
        </form>
        <div className="vb-options">
          <select
            id="playback-speed"
            className="vb-speed"
            value={String(playback.rate)}
            title={t("playbackSpeed")}
            aria-label={t("playbackSpeed")}
            onChange={(event) => player.setRate(Number(event.target.value) || 1)}
          >
            {SPEEDS.map((speed) => (
              <option key={speed} value={String(speed)}>
                {speed}x
              </option>
            ))}
          </select>
          <div className="vb-volume">
            <button
              type="button"
              className="icon-btn"
              title={silent ? t("unmute") : t("mute")}
              aria-label={silent ? t("unmute") : t("mute")}
              onClick={() => player.toggleMute()}
            >
              {silent ? <VolumeX size={15} /> : <Volume2 size={15} />}
            </button>
            <input
              id="video-volume"
              type="range"
              min={0}
              max={100}
              value={Math.round((playback.muted ? 0 : playback.volume) * 100)}
              aria-label={t("volume")}
              onChange={(event) => player.setVolume(Number(event.target.value) / 100)}
            />
          </div>
          <label className="vb-zoom" title={t("timelineZoom")}>
            <ZoomIn size={14} />
            <input
              id="timeline-zoom"
              type="range"
              min={1}
              max={6}
              step={0.25}
              value={timelineZoom}
              aria-label={t("timelineZoom")}
              onChange={(event) => useApp.setState({ timelineZoom: Number(event.target.value) || 1 })}
            />
          </label>
        </div>
      </div>
      <Timeline time={playback.time} duration={playback.duration} playing={!playback.paused} zoom={timelineZoom} />
    </section>
  );
}

function Timeline({ time, duration, playing, zoom }: { time: number; duration: number; playing: boolean; zoom: number }) {
  const t = useT();
  const annotations = useApp((state) => state.annotations);
  const waveform = useApp((state) => state.waveform);
  const selectedId = useApp((state) => state.selectedId);
  const activeId = useApp(activeVideoAnnotationId);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scrubbing = useRef<number | null>(null);
  const markers = useMemo(() => timedAnnotations(annotations), [annotations]);
  const progress = duration > 0 ? Math.min(1, Math.max(0, time / duration)) : 0;

  // Draw the waveform whenever its data or the track width changes.
  useEffect(() => {
    const content = contentRef.current;
    const canvas = canvasRef.current;
    if (!content || !canvas) return;
    const draw = () => {
      const ratio = globalThis.devicePixelRatio || 1;
      const width = Math.max(1, Math.round(content.clientWidth * ratio));
      const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) return;
      context.clearRect(0, 0, width, height);
      const peaks = waveform ?? [];
      if (!peaks.length) return;
      context.fillStyle = getComputedStyle(canvas).color;
      const middle = height / 2;
      const columns = Math.max(1, Math.floor(width / (2 * ratio)));
      for (let column = 0; column < columns; column += 1) {
        const index = Math.floor((column / columns) * peaks.length);
        const amplitude = Math.max(ratio, (peaks[index] ?? 0) * (height / 2 - ratio));
        context.fillRect(column * 2 * ratio, middle - amplitude, ratio, amplitude * 2);
      }
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(content);
    return () => observer.disconnect();
  }, [waveform, zoom]);

  // Keep the playhead in view while playing on a zoomed timeline.
  useEffect(() => {
    const scroller = scrollerRef.current;
    const content = contentRef.current;
    if (!scroller || !content || zoom <= 1 || (!playing && scrubbing.current === null)) return;
    const x = progress * content.clientWidth;
    if (x < scroller.scrollLeft + 24 || x > scroller.scrollLeft + scroller.clientWidth - 24) {
      scroller.scrollLeft = x - scroller.clientWidth / 2;
    }
  }, [progress, zoom, playing]);

  const seekFrom = (clientX: number) => {
    const content = contentRef.current;
    if (!content || duration <= 0) return;
    const rect = content.getBoundingClientRect();
    player.seek(((clientX - rect.left) / rect.width) * duration);
  };

  return (
    <div ref={scrollerRef} className="vb-scroller">
      <div
        ref={contentRef}
        className="vb-track"
        style={{ width: `${zoom * 100}%` }}
        role="slider"
        aria-label={t("timeline")}
        aria-valuemin={0}
        aria-valuemax={Math.round(duration * 10) / 10}
        aria-valuenow={Math.round(time * 10) / 10}
        aria-valuetext={formatVideoTime(time)}
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") player.seek(time - 1);
          if (event.key === "ArrowRight") player.seek(time + 1);
        }}
        onPointerDown={(event) => {
          if ((event.target as HTMLElement).closest(".vb-marker")) return;
          scrubbing.current = event.pointerId;
          event.currentTarget.setPointerCapture(event.pointerId);
          player.pause();
          seekFrom(event.clientX);
        }}
        onPointerMove={(event) => {
          if (scrubbing.current === event.pointerId) seekFrom(event.clientX);
        }}
        onPointerUp={() => {
          scrubbing.current = null;
        }}
        onPointerCancel={() => {
          scrubbing.current = null;
        }}
      >
        <canvas ref={canvasRef} className="vb-wave" aria-hidden="true" />
        <span className="vb-played" style={{ width: `${progress * 100}%` }} />
        <span className="vb-head" style={{ left: `${progress * 100}%` }} />
        {duration > 0 &&
          markers.map((annotation) => (
            <button
              key={annotation.id}
              type="button"
              className={cx("vb-marker", annotation.id === activeId && "is-active", annotation.id === selectedId && "is-selected")}
              style={
                {
                  left: `${Math.min(100, (annotation.videoTime / duration) * 100)}%`,
                  ["--c" as string]: KIND_COLOR_VAR[annotation.kind],
                } as CSSProperties
              }
              title={`${formatVideoTime(annotation.videoTime)} · ${t(`kind.${annotation.kind}`)}${
                annotation.edit ? ` · ${annotation.edit.from} → ${annotation.edit.to}` : annotation.text ? ` · ${annotation.text}` : ""
              }`}
              aria-label={`${formatVideoTime(annotation.videoTime)} ${t(`kind.${annotation.kind}`)}`}
              onClick={() => selectAnnotation(annotation.id, true)}
              onMouseEnter={() => useApp.setState({ hoverId: annotation.id })}
              onMouseLeave={() => useApp.setState({ hoverId: null })}
            />
          ))}
      </div>
    </div>
  );
}
