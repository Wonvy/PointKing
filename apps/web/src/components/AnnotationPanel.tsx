import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { AlignLeft, ChevronDown, LayoutGrid, LayoutList, PlayCircle, Search, Trash2 } from "lucide-react";
import { type Annotation, compareForDisplay, numberAnnotations } from "@shibamark/annotate";
import { KIND_COLOR_VAR, cx } from "@shibamark/ui";
import { formatVideoTime } from "@shibamark/viewer";
import { deleteAnnotation, openEditor, selectAnnotation } from "../actions";
import { type KindFilter, preferences, startTour, useApp, useT } from "../store";
import { cachedRegion, requestRegion } from "../thumbnails";
import { activeVideoAnnotationId, isTimed, isWholeFrame } from "../video";

const FILTERS: KindFilter[] = ["all", "suggest", "edit", "delete"];
type ListView = "rich" | "thumbnail" | "text";
const VIEWS: { value: ListView; icon: typeof LayoutList; label: "listViewRich" | "listViewThumb" | "listViewText" }[] = [
  { value: "rich", icon: LayoutList, label: "listViewRich" },
  { value: "thumbnail", icon: LayoutGrid, label: "listViewThumb" },
  { value: "text", icon: AlignLeft, label: "listViewText" },
];
const PREF_LIST_VIEW = "pointking2.listView";

function matches(annotation: Annotation, filter: KindFilter, query: string): boolean {
  if (filter !== "all" && annotation.kind !== filter) return false;
  if (!query) return true;
  const haystack = [annotation.text, annotation.edit?.from, annotation.edit?.to].join(" ").toLowerCase();
  return haystack.includes(query.toLowerCase());
}

function initialView(): ListView {
  const value = preferences.get(PREF_LIST_VIEW);
  return value === "thumbnail" || value === "text" ? value : "rich";
}

export function AnnotationPanel() {
  const t = useT();
  const annotations = useApp((state) => state.annotations);
  const filter = useApp((state) => state.filter);
  const query = useApp((state) => state.query);
  const selectedId = useApp((state) => state.selectedId);
  const listRef = useRef<HTMLDivElement>(null);
  const playingId = useApp(activeVideoAnnotationId);
  const [view, setView] = useState<ListView>(initialView);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [preview, setPreview] = useState<{ src: string; top: number; right: number } | null>(null);

  const numbers = useMemo(() => numberAnnotations(annotations), [annotations]);
  const sorted = useMemo(() => [...annotations].sort(compareForDisplay), [annotations]);
  const visible = sorted.filter((annotation) => matches(annotation, filter, query.trim()));
  const counts = useMemo(() => {
    const result: Record<KindFilter, number> = { all: annotations.length, suggest: 0, edit: 0, delete: 0 };
    for (const annotation of annotations) result[annotation.kind] += 1;
    return result;
  }, [annotations]);
  // Group by page only when there is more than one page to tell apart.
  const groups = useMemo(() => {
    const map = new Map<string, Annotation[]>();
    for (const annotation of visible) {
      const list = map.get(annotation.pageId) ?? [];
      list.push(annotation);
      map.set(annotation.pageId, list);
    }
    return [...map.entries()];
  }, [visible]);
  const grouped = groups.length > 1;

  useEffect(() => {
    if (!playingId) return;
    listRef.current?.querySelector(`[data-id="${CSS.escape(playingId)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [playingId]);

  useEffect(() => {
    if (!selectedId) return;
    const selected = annotations.find((annotation) => annotation.id === selectedId);
    if (selected && collapsed.has(selected.pageId)) {
      setCollapsed((current) => {
        const next = new Set(current);
        next.delete(selected.pageId);
        return next;
      });
    }
    listRef.current?.querySelector(`[data-id="${CSS.escape(selectedId)}"]`)?.scrollIntoView({ block: "nearest" });
    // Only react to selection changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  const changeView = (next: ListView) => {
    setView(next);
    preferences.set(PREF_LIST_VIEW, next);
  };

  const showPreview = (src: string, target: HTMLElement) => {
    const rect = target.getBoundingClientRect();
    setPreview({ src, top: Math.max(12, Math.min(globalThis.innerHeight - 340, rect.top - 40)), right: globalThis.innerWidth - rect.left + 12 });
  };

  const renderItem = (annotation: Annotation) =>
    view === "thumbnail" ? (
      <Tile key={annotation.id} annotation={annotation} number={numbers.get(annotation.id)} selected={selectedId === annotation.id} />
    ) : (
      <Card
        key={annotation.id}
        annotation={annotation}
        number={numbers.get(annotation.id)}
        selected={selectedId === annotation.id}
        playing={playingId === annotation.id}
        withThumbnail={view === "rich"}
        onImageHover={showPreview}
        onImageLeave={() => setPreview(null)}
      />
    );

  return (
    <aside className="panel" data-tour="panel" aria-label={t("annotations")}>
      <div className="panel-head">
        <div className="panel-title">
          <h2>
            {t("annotations")} <em>{annotations.length}</em>
          </h2>
          <div className="view-switch" role="radiogroup" aria-label={t("listView")}>
            {VIEWS.map(({ value, icon: Icon, label }) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={view === value}
                className={cx(view === value && "is-on")}
                title={t(label)}
                aria-label={t(label)}
                onClick={() => changeView(value)}
              >
                <Icon size={14} />
              </button>
            ))}
          </div>
        </div>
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

      <div ref={listRef} className={cx("panel-list", `view-${view}`)}>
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
        ) : grouped ? (
          groups.map(([pageId, items]) => {
            const isCollapsed = collapsed.has(pageId);
            return (
              <section key={pageId} className={cx("group", isCollapsed && "is-collapsed")}>
                <button
                  type="button"
                  className="group-head"
                  aria-expanded={!isCollapsed}
                  title={isCollapsed ? t("expandGroup") : t("collapseGroup")}
                  onClick={() =>
                    setCollapsed((current) => {
                      const next = new Set(current);
                      if (next.has(pageId)) next.delete(pageId);
                      else next.add(pageId);
                      return next;
                    })
                  }
                >
                  <ChevronDown size={14} />
                  {t("page", { n: pageId })}
                  <em>{items.length}</em>
                </button>
                {!isCollapsed && <div className="group-items">{items.map(renderItem)}</div>}
              </section>
            );
          })
        ) : (
          <div className="group-items">{visible.map(renderItem)}</div>
        )}
      </div>
      {preview && <img className="image-preview" src={preview.src} alt="" style={{ top: preview.top, right: preview.right }} />}
    </aside>
  );
}

function locationLabel(annotation: Annotation, t: ReturnType<typeof useT>): string {
  const where = isTimed(annotation) ? formatVideoTime(annotation.videoTime) : t("page", { n: annotation.pageId });
  return isWholeFrame(annotation) ? `${where} · ${t("wholeFrame")}` : where;
}

function itemHandlers(annotation: Annotation) {
  return {
    onClick: () => selectAnnotation(annotation.id, true),
    onDoubleClick: () => openEditor(annotation.id),
    onMouseEnter: () => useApp.setState({ hoverId: annotation.id }),
    onMouseLeave: () => useApp.setState({ hoverId: null }),
  };
}

function Card({
  annotation,
  number,
  selected,
  playing,
  withThumbnail,
  onImageHover,
  onImageLeave,
}: {
  annotation: Annotation;
  number: number | undefined;
  selected: boolean;
  playing: boolean;
  withThumbnail: boolean;
  onImageHover: (src: string, target: HTMLElement) => void;
  onImageLeave: () => void;
}) {
  const t = useT();
  const hovered = useApp((state) => state.hoverId === annotation.id);
  const language = useApp((state) => state.language);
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
  return (
    <article
      data-id={annotation.id}
      className={cx("card", selected && "is-selected", hovered && "is-hover", playing && "is-playing")}
      style={{ ["--c" as string]: KIND_COLOR_VAR[annotation.kind] } as CSSProperties}
      {...itemHandlers(annotation)}
    >
      <span className="num">{number}</span>
      <div className="card-main">
        <div className="card-head">
          <b>{t(`kind.${annotation.kind}`)}</b>
          <span>{locationLabel(annotation, t)}</span>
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
        <div className={cx("card-body", withThumbnail && "has-thumb")}>
          <div className="card-content">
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
                  <img
                    key={index}
                    src={src}
                    alt=""
                    onMouseEnter={(event) => onImageHover(src, event.currentTarget)}
                    onMouseLeave={onImageLeave}
                  />
                ))}
              </div>
            )}
            <div className="card-meta">
              {annotation.author && <span className="card-author">{annotation.author}</span>}
              <time>{timeFormat.format(annotation.updatedAt)}</time>
            </div>
          </div>
          {withThumbnail && <RegionThumb annotation={annotation} />}
        </div>
      </div>
    </article>
  );
}

function Tile({ annotation, number, selected }: { annotation: Annotation; number: number | undefined; selected: boolean }) {
  const t = useT();
  const hovered = useApp((state) => state.hoverId === annotation.id);
  const summary = annotation.edit ? `${annotation.edit.from} → ${annotation.edit.to}` : annotation.text || t(`kind.${annotation.kind}`);
  return (
    <article
      data-id={annotation.id}
      className={cx("tile", selected && "is-selected", hovered && "is-hover")}
      style={{ ["--c" as string]: KIND_COLOR_VAR[annotation.kind] } as CSSProperties}
      title={summary}
      {...itemHandlers(annotation)}
    >
      <RegionThumb annotation={annotation} />
      <span className="num">{number}</span>
      <span className="tile-caption">
        <b>{t(`kind.${annotation.kind}`)}</b> {locationLabel(annotation, t)}
      </span>
    </article>
  );
}

function RegionThumb({ annotation }: { annotation: Annotation }) {
  const docKey = useApp((state) => state.currentKey);
  const page = useApp((state) => state.loaded?.pages.find((item) => item.id === annotation.pageId) ?? null);
  const [url, setUrl] = useState<string | undefined>(() => (docKey ? cachedRegion(docKey, annotation) : undefined));

  useEffect(() => {
    if (!docKey || !page) return;
    let alive = true;
    const cached = cachedRegion(docKey, annotation);
    if (cached) {
      setUrl(cached);
      return;
    }
    requestRegion(docKey, annotation, page)
      .then((value) => {
        if (alive) setUrl(value);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
    // The crop depends on the shape and time, not on text edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docKey, page, annotation.id, annotation.shape, annotation.videoTime]);

  return <span className="region-thumb">{url ? <img src={url} alt="" /> : null}</span>;
}
