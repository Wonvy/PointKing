import { type CSSProperties, useEffect, useRef } from "react";
import { PlayCircle, RefreshCw } from "lucide-react";
import { ANNOTATION_KINDS } from "@pointking/annotate";
import { KIND_COLOR_VAR } from "@pointking/ui";
import { isDesktop } from "../desktop";
import { MOD_KEY, startTour, useApp, useT } from "../store";
import { checkForUpdates } from "../updates";

export function HelpMenu() {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const version = useApp((state) => state.appVersion);
  const language = useApp((state) => state.language);

  const shortcuts: [string, "toolAnnotate" | "toolView" | "shortcutZoom" | "shortcutFlip" | "undo" | "deleteAnnotation" | "keyCancel" | "help"][] = [
    ["T", "toolAnnotate"],
    ["V", "toolView"],
    [`${MOD_KEY} + ${language === "zh" ? "滚轮" : "Scroll"}`, "shortcutZoom"],
    ["← / →", "shortcutFlip"],
    [`${MOD_KEY} Z`, "undo"],
    ["Delete", "deleteAnnotation"],
    ["Esc", "keyCancel"],
    ["?", "help"],
  ];

  useEffect(() => {
    const close = (event: PointerEvent) => {
      const target = event.target as HTMLElement;
      if (!ref.current?.contains(target) && !target.closest(".help-btn")) useApp.setState({ helpOpen: false });
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") useApp.setState({ helpOpen: false });
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  return (
    <div ref={ref} className="help-menu" role="dialog" aria-label={t("helpTitle")}>
      <h3>{t("helpTitle")}</h3>
      <section>
        <h4>{t("helpAddTitle")}</h4>
        <p>{t("helpAddBody")}</p>
      </section>
      <section>
        <h4>{t("helpKindsTitle")}</h4>
        <ul className="kind-list">
          {ANNOTATION_KINDS.map((kind) => (
            <li key={kind} style={{ ["--c" as string]: KIND_COLOR_VAR[kind] } as CSSProperties}>
              <i />
              <b>{t(`kind.${kind}`)}</b>
              <span>{t(`kindHint.${kind}`)}</span>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h4>{t("helpEditTitle")}</h4>
        <p>{t("helpEditBody")}</p>
      </section>
      <section>
        <h4>{t("helpViewTitle")}</h4>
        <p>{t("helpViewBody")}</p>
      </section>
      <section>
        <h4>{t("shortcuts")}</h4>
        <dl className="shortcut-list">
          {shortcuts.map(([key, label]) => (
            <div key={key}>
              <dt>
                <kbd>{key}</kbd>
              </dt>
              <dd>{t(label)}</dd>
            </div>
          ))}
        </dl>
      </section>
      <button type="button" className="btn primary block" onClick={startTour}>
        <PlayCircle size={15} />
        {t("replayTour")}
      </button>
      <div className="help-foot">
        <span>{version && t("version", { version: `v${version}` })}</span>
        {isDesktop() && (
          <button
            type="button"
            className="btn sm ghost"
            onClick={() => {
              useApp.setState({ helpOpen: false });
              void checkForUpdates(true);
            }}
          >
            <RefreshCw size={13} />
            {t("updateCheck")}
          </button>
        )}
      </div>
    </div>
  );
}
