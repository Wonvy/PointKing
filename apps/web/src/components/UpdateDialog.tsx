import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Download, Sparkles, X } from "lucide-react";
import { type UpdateProgress, installUpdate, updateProgress } from "../desktop";
import { useApp, useT } from "../store";
import { notesFor, skipUpdate } from "../updates";

/** Bold and `code` inside a line; links keep their text only. */
function inline(text: string): ReactNode[] {
  const plain = text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  return plain.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**")) return <b key={index}>{part.slice(2, -2)}</b>;
    if (part.startsWith("`") && part.endsWith("`")) return <code key={index}>{part.slice(1, -1)}</code>;
    return part;
  });
}

function Notes({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (!list.length) return;
    blocks.push(
      <ul key={blocks.length}>
        {list.map((item, index) => (
          <li key={index}>{inline(item)}</li>
        ))}
      </ul>,
    );
    list = [];
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const item = /^[-*•]\s+(.*)$/.exec(line);
    if (item) {
      list.push(item[1] ?? "");
      continue;
    }
    flush();
    if (!line || /^-{3,}$/.test(line)) continue;
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    blocks.push(heading ? <h4 key={blocks.length}>{inline(heading[1] ?? "")}</h4> : <p key={blocks.length}>{inline(line)}</p>);
  }
  flush();
  return <div className="update-notes">{blocks}</div>;
}

export function UpdateDialog() {
  const t = useT();
  const update = useApp((state) => state.update);
  const language = useApp((state) => state.language);
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [failed, setFailed] = useState(false);
  const installing = progress !== null && !failed;

  const close = () => {
    if (!installing) useApp.setState({ updateOpen: false });
  };

  useEffect(() => {
    if (!installing) return;
    const timer = window.setInterval(() => {
      void updateProgress()
        .then(setProgress)
        .catch(() => {});
    }, 300);
    return () => window.clearInterval(timer);
  }, [installing]);

  const released = useMemo(() => {
    if (!update?.date) return null;
    return new Intl.DateTimeFormat(language === "zh" ? "zh-CN" : "en", { year: "numeric", month: "numeric", day: "numeric" }).format(update.date);
  }, [update, language]);

  if (!update) return null;

  const start = () => {
    setFailed(false);
    setProgress({ state: "downloading", downloaded: 0 });
    // Resolves only if something went wrong; on success the app restarts.
    installUpdate().catch(() => setFailed(true));
  };

  const percent = progress?.total ? Math.min(100, Math.round((progress.downloaded / progress.total) * 100)) : 0;
  const notes = update.notes ? notesFor(update.notes, language) : "";

  return (
    <div className="modal-backdrop" onPointerDown={(event) => event.target === event.currentTarget && close()}>
      <div className="share-dialog update-dialog" role="dialog" aria-modal="true" aria-labelledby="update-title">
        <header className="share-head">
          <Sparkles size={16} className="update-icon" />
          <h2 id="update-title">{t("updateAvailableTitle", { version: `v${update.version}` })}</h2>
          <span />
          <button type="button" className="icon-btn" aria-label={t("updateLater")} disabled={installing} onClick={close}>
            <X size={16} />
          </button>
        </header>
        <div className="share-body">
          <p className="share-note">
            {t("updateCurrent", { version: `v${update.currentVersion}` })}
            {released && ` · ${t("updateDate", { date: released })}`}
          </p>
          <label className="share-label">{t("updateNotes")}</label>
          {notes ? <Notes text={notes} /> : <p className="share-note">{t("updateNoNotes")}</p>}
          {installing && (
            <div className="update-progress" role="status">
              <div className="update-bar">
                <i style={{ width: `${progress?.state === "installing" ? 100 : percent}%` }} />
              </div>
              <span>{progress?.state === "installing" ? t("updateInstalling") : t("updateDownloading", { percent })}</span>
            </div>
          )}
          {failed && <p className="share-error">{t("updateFailed")}</p>}
        </div>
        <footer className="share-foot update-foot">
          <button type="button" className="btn ghost" disabled={installing} onClick={() => skipUpdate(update.version)}>
            {t("updateSkip")}
          </button>
          <span />
          <button type="button" className="btn" disabled={installing} onClick={close}>
            {t("updateLater")}
          </button>
          <button type="button" className="btn primary" disabled={installing} onClick={start}>
            <Download size={14} />
            {failed ? t("updateRetry") : t("updateNow")}
          </button>
        </footer>
      </div>
    </div>
  );
}
