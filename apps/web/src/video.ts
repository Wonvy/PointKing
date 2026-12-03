/**
 * The one <video> element of the current document and its playback state.
 * The element lives in PageView; this module mirrors it into the store so
 * the timeline, annotation list and canvas can react.
 */
import type { Annotation } from "@shibamark/annotate";
import { type AppState, type Playback, useApp } from "./store";

/** Annotations show on the canvas within this many seconds of their time. */
export const VISIBLE_WINDOW = 0.35;
/** The list highlights the annotation playing within this window. */
export const ACTIVE_WINDOW = 0.45;
/** Previous/next skip annotations closer than this to the playhead. */
const NAVIGATION_TOLERANCE = 0.08;

const EVENTS = [
  "loadedmetadata",
  "durationchange",
  "play",
  "pause",
  "ratechange",
  "volumechange",
  "seeking",
  "seeked",
  "timeupdate",
  "ended",
] as const;

let element: HTMLVideoElement | null = null;
let frame = 0;

function snapshot(video: HTMLVideoElement): Playback {
  return {
    time: video.currentTime || 0,
    duration: Number.isFinite(video.duration) ? video.duration : 0,
    paused: video.paused,
    rate: video.playbackRate || 1,
    volume: video.volume,
    muted: video.muted,
  };
}

function publish(): void {
  if (element) useApp.setState({ playback: snapshot(element) });
}

function tick(): void {
  publish();
  if (element && !element.paused) frame = requestAnimationFrame(tick);
}

function onEvent(event: Event): void {
  publish();
  if (event.type === "play") {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(tick);
  }
}

export function attachVideo(video: HTMLVideoElement): void {
  if (element === video) return;
  if (element) detachVideo(element);
  element = video;
  EVENTS.forEach((name) => video.addEventListener(name, onEvent));
  publish();
}

export function detachVideo(video: HTMLVideoElement): void {
  if (element !== video) return;
  EVENTS.forEach((name) => video.removeEventListener(name, onEvent));
  cancelAnimationFrame(frame);
  video.pause();
  element = null;
  useApp.setState({ playback: null });
}

export const player = {
  get active(): boolean {
    return element !== null;
  },
  time(): number {
    return element?.currentTime ?? 0;
  },
  play(): void {
    void element?.play().catch(() => {});
  },
  pause(): void {
    element?.pause();
  },
  toggle(): void {
    if (!element) return;
    if (element.paused) player.play();
    else player.pause();
  },
  seek(seconds: number): void {
    if (!element) return;
    const duration = Number.isFinite(element.duration) ? element.duration : seconds;
    element.currentTime = Math.min(Math.max(0, seconds), Math.max(0, duration));
    publish();
  },
  setRate(rate: number): void {
    if (element) element.playbackRate = rate;
  },
  setVolume(volume: number): void {
    if (!element) return;
    element.volume = Math.min(1, Math.max(0, volume));
    element.muted = element.volume === 0;
  },
  toggleMute(): void {
    if (!element) return;
    if (element.muted || element.volume === 0) {
      if (element.volume === 0) element.volume = 1;
      element.muted = false;
    } else {
      element.muted = true;
    }
  },
};

export function isTimed(annotation: Annotation): annotation is Annotation & { videoTime: number } {
  return typeof annotation.videoTime === "number" && Number.isFinite(annotation.videoTime);
}

/** Timed annotations sorted by time, then creation. */
export function timedAnnotations(annotations: readonly Annotation[]): (Annotation & { videoTime: number })[] {
  return annotations.filter(isTimed).sort((a, b) => a.videoTime - b.videoTime || a.createdAt - b.createdAt);
}

/** The annotation closest to the playhead, if one is within ACTIVE_WINDOW. */
export function activeVideoAnnotationId(state: Pick<AppState, "playback" | "annotations">): string | null {
  const time = state.playback?.time;
  if (time === undefined) return null;
  let best: { id: string; distance: number } | null = null;
  for (const annotation of state.annotations) {
    if (!isTimed(annotation)) continue;
    const distance = Math.abs(annotation.videoTime - time);
    if (distance <= ACTIVE_WINDOW && (!best || distance < best.distance)) best = { id: annotation.id, distance };
  }
  return best?.id ?? null;
}

export function adjacentAnnotation(
  annotations: readonly Annotation[],
  time: number,
  direction: "previous" | "next",
): (Annotation & { videoTime: number }) | null {
  const sorted = timedAnnotations(annotations);
  if (direction === "previous") {
    for (let index = sorted.length - 1; index >= 0; index -= 1) {
      const candidate = sorted[index]!;
      if (candidate.videoTime < time - NAVIGATION_TOLERANCE) return candidate;
    }
    return null;
  }
  return sorted.find((candidate) => candidate.videoTime > time + NAVIGATION_TOLERANCE) ?? null;
}

/** True when the box covers the whole frame (quick frame comments). */
export function isWholeFrame(annotation: Annotation): boolean {
  const shape = annotation.shape;
  return shape.type === "rect" && shape.x <= 0.01 && shape.y <= 0.01 && shape.width >= 99.99 && shape.height >= 99.99;
}
