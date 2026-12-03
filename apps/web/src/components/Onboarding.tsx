import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MessageKey } from "@shibamark/i18n";
import { ANNOTATION_KINDS } from "@shibamark/annotate";
import { KIND_COLOR_VAR, cx } from "@shibamark/ui";
import { endTour, useApp, useT } from "../store";

type Placement = "center" | "top" | "bottom" | "left" | "inside";
type Art = "welcome" | "canvas" | "editor";

interface Step {
  /** Value of a `data-tour` attribute to spotlight; none = centred card. */
  target?: string;
  placement: Placement;
  title: MessageKey;
  body: MessageKey;
  art?: Art;
  onEnter?: () => void;
}

const STEPS: Step[] = [
  { placement: "center", title: "tourWelcomeTitle", body: "tourWelcomeBody", art: "welcome" },
  {
    target: "tools",
    placement: "top",
    title: "tourToolsTitle",
    body: "tourToolsBody",
    onEnter: () => useApp.setState({ tool: "annotate" }),
  },
  { target: "canvas", placement: "inside", title: "tourCanvasTitle", body: "tourCanvasBody", art: "canvas" },
  { target: "canvas", placement: "inside", title: "tourEditorTitle", body: "tourEditorBody", art: "editor" },
  { target: "panel", placement: "left", title: "tourPanelTitle", body: "tourPanelBody" },
  { target: "help", placement: "bottom", title: "tourHelpTitle", body: "tourHelpBody" },
];

const CARD_WIDTH = 360;
const SPOT_PADDING = 8;

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

function measure(target: string | undefined): Box | null {
  if (!target) return null;
  const element = document.querySelector<HTMLElement>(`[data-tour="${target}"]`);
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return null;
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
}

function sameBox(a: Box | null, b: Box | null): boolean {
  if (!a || !b) return a === b;
  return a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;
}

function cardPosition(box: Box | null, placement: Placement): CSSProperties {
  const width = globalThis.innerWidth;
  const height = globalThis.innerHeight;
  const clampX = (x: number) => Math.max(16, Math.min(width - CARD_WIDTH - 16, x));
  if (!box || placement === "center") return { left: "50%", top: "50%", transform: "translate(-50%, -50%)" };
  switch (placement) {
    case "top":
      return { left: clampX(box.left + box.width / 2 - CARD_WIDTH / 2), bottom: height - box.top + SPOT_PADDING + 14 };
    case "bottom":
      return { left: clampX(box.left + box.width - CARD_WIDTH), top: box.top + box.height + SPOT_PADDING + 14 };
    case "left":
      return { left: Math.max(16, box.left - CARD_WIDTH - SPOT_PADDING - 14), top: Math.max(16, Math.min(height - 380, box.top + 48)) };
    case "inside":
      return { left: clampX(box.left + box.width / 2 - CARD_WIDTH / 2), top: box.top + box.height / 2, transform: "translateY(-50%)" };
  }
}

export function Onboarding() {
  const t = useT();
  const tour = useApp((state) => state.tour);
  const [box, setBox] = useState<Box | null>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const step = STEPS[Math.min(tour.step, STEPS.length - 1)]!;
  const isLast = tour.step >= STEPS.length - 1;

  // Follow the target while the layout settles (panels, fonts, window resizes).
  useLayoutEffect(() => {
    if (!tour.open) return;
    let frame = 0;
    let current: Box | null = null;
    const tick = () => {
      const next = measure(step.target);
      if (!sameBox(current, next)) {
        current = next;
        setBox(next);
      }
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [tour.open, step.target]);

  useEffect(() => {
    if (!tour.open) return;
    step.onEnter?.();
    primaryRef.current?.focus({ preventScroll: true });
  }, [tour.open, tour.step, step]);

  useEffect(() => {
    if (!tour.open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        endTour();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        go(1);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        go(-1);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  if (!tour.open) return null;

  function go(delta: number) {
    const next = tour.step + delta;
    if (next >= STEPS.length) {
      endTour();
      useApp.setState({ tool: "annotate" });
      return;
    }
    if (next < 0) return;
    useApp.setState({ tour: { open: true, step: next } });
  }

  const spotlight = box && step.placement !== "center" ? box : null;
  const placement = spotlight ? step.placement : "center";

  return (
    <div className="tour" role="dialog" aria-modal="true" aria-labelledby="tour-title">
      {spotlight ? (
        <div
          className="tour-spot"
          style={{
            left: spotlight.left - SPOT_PADDING,
            top: spotlight.top - SPOT_PADDING,
            width: spotlight.width + SPOT_PADDING * 2,
            height: spotlight.height + SPOT_PADDING * 2,
          }}
        />
      ) : (
        <div className="tour-scrim" />
      )}
      <div className={cx("tour-card", `place-${placement}`)} style={{ ...cardPosition(spotlight, placement), width: CARD_WIDTH }}>
        {step.art && <TourArt art={step.art} />}
        <div className="tour-step">{t("tourStep", { n: tour.step + 1, total: STEPS.length })}</div>
        <h2 id="tour-title">{t(step.title)}</h2>
        <p>{t(step.body)}</p>
        <div className="tour-foot">
          <div className="tour-dots" aria-hidden="true">
            {STEPS.map((_, index) => (
              <i key={index} className={cx(index === tour.step && "is-on")} />
            ))}
          </div>
          {!isLast && (
            <button type="button" className="btn ghost" onClick={endTour}>
              {t("tourSkip")}
            </button>
          )}
          {tour.step > 0 && (
            <button type="button" className="btn" onClick={() => go(-1)}>
              {t("tourBack")}
            </button>
          )}
          <button ref={primaryRef} type="button" className="btn primary" onClick={() => go(1)}>
            {tour.step === 0 ? t("tourStart") : isLast ? t("tourDone") : t("tourNext")}
          </button>
        </div>
      </div>
    </div>
  );
}

function TourArt({ art }: { art: Art }) {
  const t = useT();
  if (art === "canvas") {
    return (
      <svg className="tour-art demo" viewBox="0 0 320 128" aria-hidden="true">
        <rect className="demo-bg" x="0" y="0" width="320" height="128" rx="10" />
        <rect className="demo-page" x="84" y="12" width="152" height="104" rx="3" />
        <rect className="demo-line" x="100" y="26" width="84" height="9" rx="2" />
        <rect className="demo-line soft" x="100" y="42" width="120" height="5" rx="2" />
        <rect className="demo-line soft" x="100" y="52" width="104" height="5" rx="2" />
        <rect className="demo-block" x="100" y="66" width="56" height="36" rx="2" />
        <rect className="demo-box" x="95" y="61" width="66" height="46" rx="2" />
        <g className="demo-badge">
          <path d="M95 50 h10 a6 6 0 0 1 6 6 v0 a6 6 0 0 1 -6 6 h-10 l0 0 z" />
          <text x="101" y="59.5">1</text>
        </g>
        <g className="demo-cursor">
          <path d="M0 0 L0 15 L4 11 L7 18 L10 16.5 L7 10 L12 10 Z" />
        </g>
      </svg>
    );
  }
  if (art === "editor") {
    return (
      <div className="tour-art mini-editor" aria-hidden="true">
        <div className="mini-tabs">
          {ANNOTATION_KINDS.map((kind) => (
            <span key={kind} className={cx(kind === "edit" && "is-on")} style={{ ["--c" as string]: KIND_COLOR_VAR[kind] } as CSSProperties}>
              <i />
              {t(`kind.${kind}`)}
            </span>
          ))}
        </div>
        <ul className="mini-kinds">
          {ANNOTATION_KINDS.map((kind) => (
            <li key={kind} style={{ ["--c" as string]: KIND_COLOR_VAR[kind] } as CSSProperties}>
              <b>{t(`kind.${kind}`)}</b>
              {t(`kindHint.${kind}`)}
            </li>
          ))}
        </ul>
        <div className="mini-diff">
          <del>¥28</del>
          <span>→</span>
          <ins>¥26</ins>
          <kbd>↵</kbd>
        </div>
      </div>
    );
  }
  return (
    <div className="tour-art welcome" aria-hidden="true">
      <div className="welcome-page">
        <span className="w-line" />
        <span className="w-line soft" />
        <span className="w-block" />
        <span className="w-pin" style={{ ["--c" as string]: "var(--suggest)" } as CSSProperties}>1</span>
        <span className="w-box" style={{ ["--c" as string]: "var(--edit)" } as CSSProperties}>
          <span className="w-pin">2</span>
        </span>
        <span className="w-del" style={{ ["--c" as string]: "var(--delete)" } as CSSProperties}>
          <span className="w-pin">3</span>
        </span>
      </div>
    </div>
  );
}
