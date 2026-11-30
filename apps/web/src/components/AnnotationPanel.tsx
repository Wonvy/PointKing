import { type CSSProperties, useEffect, useMemo, useRef } from "react";
import { PlayCircle, Search, Trash2 } from "lucide-react";
import { type Annotation, compareForDisplay, numberAnnotations } from "@pointking/annotate";
import { KIND_COLOR_VAR, cx } from "@pointking/ui";
import { deleteAnnotation, openEditor, selectAnnotation } from "../actions";
import { type KindFilter, startTour, useApp, useT } from "../store";

const FILTERS: KindFilter[] = ["all", "suggest", "edit", "delete"];

function matches(annotation: Annotation, filter: KindFilter, query: string): boolean {
  if (filter !== "all" && annotation.kind !== filter) return false;
  if (!query) return true;
  const haystack = [annotation.text, annotation.edit?.from, annotation.edit?.to].join(" ").toLowerCase();
  return haystack.includes(query.toLowerCase());
}

export function AnnotationPanel() {
  const t = useT();
  const annotations = useApp((state) => state.annotations);
  const filter = useApp((state) => state.filter);
  const query = useApp((state) => state.query);
  const selectedId = useApp((state) => state.selectedId);
  const hoverId = useApp((state) => state.hoverId);
  const language = useApp((state) => state.language);
  const listRef = useRef<HTMLDivElement>(null);

  const numbers = useMemo(() => numberAnnotations(annotations), [annotations]);
  const sorted = useMemo(() => [...annotations].sort(compareForDisplay), [annotations]);
  const visible = sorted.filter((annotation) => matches(annotation, filter, query.trim()));
  const counts = useMemo(() => {
    const result: Record<KindFilter, number> = { all: annotations.length, suggest: 0, edit: 0, delete: 0 };
    for (const annotation of annotations) result[annotation.kind] += 1;
    return result;
  }, [annotations]);

  const timeFormat = useMemo(
    () =>
      new Intl.DateTimeFormat(language === "zh" ? "zh-CN" : "en", {
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }),
    [language],
  );

  useEffect(() => {
    if (!selectedId) return;
    listRef.current?.querySelector(`[data-id="${CSS.escape(selectedId)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  return (
    <aside className="panel" data-tour="panel" aria-label={t("annotations")}>
      <div className="panel-head">
        <h2>
          {t("annotations")} <em>{annotations.length}</em>
        </h2>
        <label className="search">
          <Search size={14} />
          <input
            id="annotation-search"
            type="search"
            value={query}
            placeholder={t("search")}
            onChange={(event) => useApp.setState({ query: event.target.value })}
          />
        </label>
        <div className="chips" role="tablist">
          {FILTERS.map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={filter === item}
              className={cx("chip", filter === item && "is-on")}
              style={item === "all" ? undefined : ({ ["--c" as string]: KIND_COLOR_VAR[item] } as CSSProperties)}
              onClick={() => useApp.setState({ filter: item })}
            >
              {item !== "all" && <i className="chip-dot" />}
              {item === "all" ? t("filterAll") : t(`kind.${item}`)} {counts[item]}
            </button>
          ))}
        </div>
      </div>

      <div ref={listRef} className="panel-list">
        {annotations.length === 0 ? (
          <div className="panel-empty">
            <h3>{t("panelEmptyTitle")}</h3>
            <ol>
              <li>{t("panelStep1")}</li>
              <li>{t("panelStep2")}</li>
              <li>{t("panelStep3")}</li>
            </ol>
            <button type="button" className="btn" onClick={startTour}>
              <PlayCircle size={15} />
              {t("showMe")}
            </button>
          </div>
        ) : visible.length === 0 ? (
          <p className="panel-none">{t("noMatches")}</p>
        ) : (
          visible.map((annotation) => (
            <article
              key={annotation.id}
              data-id={annotation.id}
              className={cx("card", selectedId === annotation.id && "is-selected", hoverId === annotation.id && "is-hover")}
              style={{ ["--c" as string]: KIND_COLOR_VAR[annotation.kind] } as CSSProperties}
              onClick={() => selectAnnotation(annotation.id, true)}
              onDoubleClick={() => openEditor(annotation.id)}
              onMouseEnter={() => useApp.setState({ hoverId: annotation.id })}
              onMouseLeave={() => useApp.setState({ hoverId: null })}
            >
              <span className="num">{numbers.get(annotation.id)}</span>
              <div className="card-main">
                <div className="card-head">
                  <b>{t(`kind.${annotation.kind}`)}</b>
                  <span>{t("page", { n: annotation.pageId })}</span>
                  <button
                    type="button"
                    className="icon-btn"
                    title={t("deleteAnnotation")}
                    aria-label={t("deleteAnnotation")}
                    onClick={(event) => {
                      event.stopPropagation();
                      deleteAnnotation(annotation.id);
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
                {annotation.edit && (
                  <div className="diff">
                    <del>{annotation.edit.from || "—"}</del>
                    <span aria-hidden="true">→</span>
                    <ins>{annotation.edit.to || "—"}</ins>
                  </div>
                )}
                {annotation.text && <p className="card-text">{annotation.text}</p>}
                {annotation.images.length > 0 && (
                  <div className="card-images">
                    {annotation.images.slice(0, 4).map((src, index) => (
                      <img key={index} src={src} alt="" />
                    ))}
                  </div>
                )}
                <time>{timeFormat.format(annotation.updatedAt)}</time>
              </div>
            </article>
          ))
        )}
      </div>
    </aside>
  );
}
