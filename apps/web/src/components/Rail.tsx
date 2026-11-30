import { useEffect, useRef, useState } from "react";
import { FilePlus2, FileText, ImagePlus, Pencil, Plus, Trash2, X } from "lucide-react";
import type { DocumentSummary } from "@pointking/library";
import { cx } from "@pointking/ui";
import { appendImages, createBoard, deleteDocument, deleteDocuments, openDocument, openFiles, renameDocument } from "../actions";
import { useApp, useT } from "../store";

export const FILE_ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp,.mp4,application/pdf,image/png,image/jpeg,image/webp,video/mp4";

export function useFilePicker(id: string, options: { accept?: string; appendToCurrent?: boolean } = {}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const input = (
    <input
      ref={inputRef}
      id={id}
      type="file"
      multiple
      hidden
      accept={options.accept ?? FILE_ACCEPT}
      onChange={(event) => {
        const files = [...(event.target.files ?? [])];
        event.target.value = "";
        if (!files.length) return;
        if (options.appendToCurrent) void appendImages(files);
        else void openFiles(files);
      }}
    />
  );
  return { input, open: () => inputRef.current?.click() };
}

export function Rail() {
  const t = useT();
  const documents = useApp((state) => state.documents);
  const currentKey = useApp((state) => state.currentKey);
  const picker = useFilePicker("rail-file-picker");
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  // Drop selections that point at deleted files.
  useEffect(() => {
    setSelected((current) => {
      const keys = new Set(documents.map((doc) => doc.key));
      const next = new Set([...current].filter((key) => keys.has(key)));
      return next.size === current.size ? current : next;
    });
  }, [documents]);

  useEffect(() => {
    if (!confirming) return;
    const timer = window.setTimeout(() => setConfirming(false), 3000);
    return () => window.clearTimeout(timer);
  }, [confirming]);

  const onItemClick = (doc: DocumentSummary, event: React.MouseEvent) => {
    if (event.metaKey || event.ctrlKey) {
      setSelected((current) => {
        const next = new Set(current.size === 0 && currentKey ? [currentKey] : current);
        if (next.has(doc.key)) next.delete(doc.key);
        else next.add(doc.key);
        return next;
      });
      setAnchor(doc.key);
      return;
    }
    if (event.shiftKey) {
      const from = documents.findIndex((item) => item.key === (anchor ?? currentKey));
      const to = documents.findIndex((item) => item.key === doc.key);
      if (from >= 0 && to >= 0) {
        const [start, end] = from < to ? [from, to] : [to, from];
        setSelected(new Set(documents.slice(start, end + 1).map((item) => item.key)));
        return;
      }
    }
    setSelected(new Set());
    setAnchor(doc.key);
    void openDocument(doc.key);
  };

  const clearSelection = () => {
    setSelected(new Set());
    setConfirming(false);
  };

  return (
    <aside className="rail" aria-label={t("files")}>
      <div className="rail-head">
        <h2>
          {t("files")} <em>{documents.length}</em>
        </h2>
        <button type="button" className="icon-btn" title={t("newBoard")} aria-label={t("newBoard")} onClick={() => void createBoard()}>
          <FilePlus2 size={16} />
        </button>
        <button type="button" className="btn sm" onClick={picker.open}>
          <Plus size={14} />
          {t("openFile")}
        </button>
        {picker.input}
      </div>
      <div className="doc-list" title={t("multiSelectHint")}>
        {documents.map((doc) => (
          <DocumentItem
            key={doc.key}
            doc={doc}
            active={doc.key === currentKey}
            checked={selected.has(doc.key)}
            onClick={(event) => onItemClick(doc, event)}
          />
        ))}
      </div>
      {selected.size > 0 ? (
        <div className="select-bar" role="toolbar">
          <span>{t("selectedCount", { n: selected.size })}</span>
          <button
            type="button"
            className={cx("btn sm", confirming ? "danger-solid" : "danger")}
            onClick={() => {
              if (confirming) {
                void deleteDocuments([...selected]);
                clearSelection();
              } else {
                setConfirming(true);
              }
            }}
          >
            <Trash2 size={13} />
            {confirming ? t("confirmDeleteSelected", { n: selected.size }) : t("deleteSelected")}
          </button>
          <button type="button" className="icon-btn" title={t("clearSelection")} aria-label={t("clearSelection")} onClick={clearSelection}>
            <X size={14} />
          </button>
        </div>
      ) : (
        <button type="button" className="drop-card" onClick={picker.open}>
          <ImagePlus size={18} />
          <span>{t("dropCard")}</span>
        </button>
      )}
    </aside>
  );
}

function DocumentItem({
  doc,
  active,
  checked,
  onClick,
}: {
  doc: DocumentSummary;
  active: boolean;
  checked: boolean;
  onClick: (event: React.MouseEvent) => void;
}) {
  const t = useT();
  const [confirming, setConfirming] = useState(false);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(doc.name);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!confirming) return;
    const timer = window.setTimeout(() => setConfirming(false), 2500);
    return () => window.clearTimeout(timer);
  }, [confirming]);

  useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  const startRename = () => {
    setName(doc.name);
    setEditing(true);
  };
  const finishRename = (save: boolean) => {
    setEditing(false);
    if (save && name.trim() && name.trim() !== doc.name) void renameDocument(doc.key, name);
  };

  const meta = [doc.pageCount ? t("pages", { n: doc.pageCount }) : null, doc.size ? formatBytes(doc.size) : null]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className={cx("doc", active && "is-active", checked && "is-checked")}>
      {editing ? (
        <div className="doc-open">
          <span className="doc-thumb">{doc.thumbnail ? <img src={doc.thumbnail} alt="" /> : <FileText size={18} />}</span>
          <input
            ref={inputRef}
            id={`rename-${doc.key}`}
            className="doc-rename"
            value={name}
            aria-label={t("rename")}
            onChange={(event) => setName(event.target.value)}
            onBlur={() => finishRename(true)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) finishRename(true);
              if (event.key === "Escape") finishRename(false);
            }}
          />
        </div>
      ) : (
        <button
          type="button"
          className="doc-open"
          aria-current={active || undefined}
          aria-pressed={checked || undefined}
          onClick={onClick}
          onDoubleClick={startRename}
        >
          <span className="doc-thumb">{doc.thumbnail ? <img src={doc.thumbnail} alt="" /> : <FileText size={18} />}</span>
          <span className="doc-text">
            <b>{doc.name}</b>
            <small>{meta}</small>
          </span>
        </button>
      )}
      {!editing && (
        <div className="doc-actions">
          {!confirming && (
            <button type="button" className="icon-btn" title={t("rename")} aria-label={t("rename")} onClick={startRename}>
              <Pencil size={13} />
            </button>
          )}
          <button
            type="button"
            className={cx("icon-btn", "doc-delete", confirming && "is-confirming")}
            title={confirming ? t("confirmDeleteFile") : t("deleteFile")}
            aria-label={confirming ? t("confirmDeleteFile") : t("deleteFile")}
            onClick={() => {
              if (confirming) void deleteDocument(doc.key);
              else setConfirming(true);
            }}
          >
            <Trash2 size={13} />
            {confirming && <span>{t("confirmDeleteFile")}</span>}
          </button>
        </div>
      )}
    </div>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
