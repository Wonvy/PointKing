import { useEffect, useRef, useState } from "react";
import { FileText, ImagePlus, Plus, Trash2 } from "lucide-react";
import type { DocumentSummary } from "@pointking/library";
import { cx } from "@pointking/ui";
import { deleteDocument, openDocument, openFiles } from "../actions";
import { useApp, useT } from "../store";

export const FILE_ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp,.mp4,application/pdf,image/png,image/jpeg,image/webp,video/mp4";

export function useFilePicker(id: string) {
  const inputRef = useRef<HTMLInputElement>(null);
  const input = (
    <input
      ref={inputRef}
      id={id}
      type="file"
      multiple
      hidden
      accept={FILE_ACCEPT}
      onChange={(event) => {
        const files = [...(event.target.files ?? [])];
        event.target.value = "";
        if (files.length) void openFiles(files);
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

  return (
    <aside className="rail" aria-label={t("files")}>
      <div className="rail-head">
        <h2>
          {t("files")} <em>{documents.length}</em>
        </h2>
        <button type="button" className="btn sm" onClick={picker.open}>
          <Plus size={14} />
          {t("openFile")}
        </button>
        {picker.input}
      </div>
      <div className="doc-list">
        {documents.map((doc) => (
          <DocumentItem key={doc.key} doc={doc} active={doc.key === currentKey} />
        ))}
      </div>
      <button type="button" className="drop-card" onClick={picker.open}>
        <ImagePlus size={18} />
        <span>{t("dropCard")}</span>
      </button>
    </aside>
  );
}

function DocumentItem({ doc, active }: { doc: DocumentSummary; active: boolean }) {
  const t = useT();
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (!confirming) return;
    const timer = window.setTimeout(() => setConfirming(false), 2500);
    return () => window.clearTimeout(timer);
  }, [confirming]);

  const meta = [doc.pageCount ? t("pages", { n: doc.pageCount }) : null, doc.size ? formatBytes(doc.size) : null]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className={cx("doc", active && "is-active")}>
      <button type="button" className="doc-open" aria-current={active || undefined} onClick={() => void openDocument(doc.key)}>
        <span className="doc-thumb">{doc.thumbnail ? <img src={doc.thumbnail} alt="" /> : <FileText size={18} />}</span>
        <span className="doc-text">
          <b>{doc.name}</b>
          <small>{meta}</small>
        </span>
      </button>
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
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
