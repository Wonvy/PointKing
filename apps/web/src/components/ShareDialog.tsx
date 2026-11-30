import { useEffect, useMemo, useState } from "react";
import { Copy, Globe, Link2, Lock, RefreshCw, Users, X } from "lucide-react";
import { cx } from "@pointking/ui";
import { ApiError, type AccessEntry, shareLink } from "../api";
import {
  PREF_DESIGNER_NAME,
  changeShareExpiry,
  createShareForCurrent,
  defaultServer,
  fetchAccessLog,
  forgetShare,
  normalizeServer,
  rotateSharePin,
  shareMessage,
  stopSharing,
} from "../share";
import { preferences, showToast, useApp, useT } from "../store";

const EXPIRY_OPTIONS: { days: number | null; label: "expiry1" | "expiry7" | "expiry30" | "expiryNever" }[] = [
  { days: 1, label: "expiry1" },
  { days: 7, label: "expiry7" },
  { days: 30, label: "expiry30" },
  { days: null, label: "expiryNever" },
];

const DAY = 24 * 60 * 60 * 1000;

function daysFromExpiry(share: { expiresAt: number | null; createdAt: number }): number | null {
  if (share.expiresAt === null) return null;
  const days = Math.round((share.expiresAt - share.createdAt) / DAY);
  return [1, 7, 30].includes(days) ? days : 7;
}

async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
}

export function ShareDialog() {
  const t = useT();
  const share = useApp((state) => state.currentShare);
  const status = useApp((state) => state.shareStatus);
  const title = useApp((state) => state.currentName);
  const language = useApp((state) => state.language);
  const [server, setServer] = useState(defaultServer);
  const [inviter, setInviter] = useState(() => preferences.get(PREF_DESIGNER_NAME) ?? "");
  const [expiry, setExpiry] = useState<number | null>(7);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmStop, setConfirmStop] = useState(false);
  const [busy, setBusy] = useState(false);
  const [access, setAccess] = useState<AccessEntry[] | null>(null);

  const close = () => useApp.setState({ shareOpen: false });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!share || status === "gone") return;
    let alive = true;
    void fetchAccessLog()
      .then((entries) => alive && setAccess(entries))
      .catch(() => alive && setAccess(null));
    return () => {
      alive = false;
    };
  }, [share, status]);

  useEffect(() => {
    if (!confirmStop) return;
    const timer = window.setTimeout(() => setConfirmStop(false), 3000);
    return () => window.clearTimeout(timer);
  }, [confirmStop]);

  const timeFormat = useMemo(
    () => new Intl.DateTimeFormat(language === "zh" ? "zh-CN" : "en", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }),
    [language],
  );

  const run = async (task: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (cause) {
      const message = cause instanceof ApiError ? (cause.code === "network" ? t("shareSyncOffline") : cause.code) : String((cause as Error)?.message ?? cause);
      setError(t("shareFailed", { message }));
    } finally {
      setBusy(false);
    }
  };

  const create = () =>
    run(async () => {
      let base: string;
      try {
        base = normalizeServer(server);
      } catch {
        base = "";
      }
      if (!base) {
        setError(t("shareServerMissing"));
        return;
      }
      await createShareForCurrent(base, expiry, inviter.trim(), (done, total) => setProgress({ done, total }));
      setProgress(null);
    }).finally(() => setProgress(null));

  const link = share ? shareLink(share.server, share.id) : "";

  return (
    <div className="modal-backdrop" onPointerDown={(event) => event.target === event.currentTarget && close()}>
      <div className="share-dialog" role="dialog" aria-modal="true" aria-labelledby="share-title">
        <header className="share-head">
          <h2 id="share-title">{t("shareTitle")}</h2>
          <span>{title}</span>
          <button type="button" className="icon-btn" aria-label={t("cancel")} onClick={close}>
            <X size={16} />
          </button>
        </header>

        {share && status !== "gone" ? (
          <div className="share-body">
            <div className={cx("share-status", status === "offline" && "is-offline")}>
              <span className="dot" />
              <b>{t("shareActive")}</b>
              <span>
                {status === "offline" ? t("shareSyncOffline") : status === "syncing" ? t("shareSyncing") : t("shareSyncOk")}
              </span>
              <small>{new URL(share.server).host}</small>
            </div>

            <label className="share-label">
              <Link2 size={13} />
              {t("shareLink")}
            </label>
            <div className="share-field">
              <span>{link}</span>
              <button
                type="button"
                className="btn sm"
                onClick={async () => showToast((await copyText(link)) ? t("shareCopied") : link)}
              >
                <Copy size={13} />
              </button>
            </div>

            <label className="share-label">
              <Lock size={13} />
              {t("sharePin")}
            </label>
            <div className="share-pin">
              {share.pin.split("").map((digit, index) => (
                <span key={index} className={cx(index === 3 && "gap")}>
                  {digit}
                </span>
              ))}
              <button type="button" className="btn sm" disabled={busy} onClick={() => void run(rotateSharePin)}>
                <RefreshCw size={13} />
                {t("sharePinRotate")}
              </button>
            </div>

            <label className="share-label">{t("shareExpiry")}</label>
            <div className="chips">
              {EXPIRY_OPTIONS.map((option) => (
                <button
                  key={option.label}
                  type="button"
                  className={cx("chip", daysFromExpiry(share) === option.days && "is-on")}
                  disabled={busy}
                  onClick={() => void run(() => changeShareExpiry(option.days))}
                >
                  {t(option.label)}
                </button>
              ))}
            </div>

            <div className="share-message">{shareMessage(share, title, language)}</div>

            <details className="share-access">
              <summary>
                <Users size={13} />
                {t("shareAccess")} <em>{access?.length ?? 0}</em>
              </summary>
              {access && access.length > 0 ? (
                <ul>
                  {access.slice(0, 20).map((entry, index) => (
                    <li key={index}>
                      <b>{entry.name}</b>
                      <span>{entry.ip}</span>
                      <time>{timeFormat.format(entry.at)}</time>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>{t("shareNoAccess")}</p>
              )}
            </details>
            {error && <p className="share-error">{error}</p>}
          </div>
        ) : (
          <div className="share-body">
            {share && status === "gone" && <p className="share-error">{t("shareGone")}</p>}
            <label className="share-label" htmlFor="share-server">
              <Globe size={13} />
              {t("shareServer")}
            </label>
            <input
              id="share-server"
              className="share-input"
              value={server}
              placeholder="https://pk.yourstudio.cn/"
              onChange={(event) => setServer(event.target.value)}
            />
            <small className="share-hint">{t("shareServerHint")}</small>
            <label className="share-label" htmlFor="share-inviter">
              {t("shareInviter")}
            </label>
            <input
              id="share-inviter"
              className="share-input"
              value={inviter}
              maxLength={40}
              placeholder="王设计"
              onChange={(event) => setInviter(event.target.value)}
            />
            <label className="share-label">{t("shareExpiry")}</label>
            <div className="chips">
              {EXPIRY_OPTIONS.map((option) => (
                <button
                  key={option.label}
                  type="button"
                  className={cx("chip", expiry === option.days && "is-on")}
                  onClick={() => setExpiry(option.days)}
                >
                  {t(option.label)}
                </button>
              ))}
            </div>
            {error && <p className="share-error">{error}</p>}
          </div>
        )}

        <footer className="share-foot">
          {share && status !== "gone" ? (
            <>
              <button
                type="button"
                className={cx("btn", confirmStop ? "danger-solid" : "danger")}
                disabled={busy}
                onClick={() => {
                  if (confirmStop) void run(stopSharing);
                  else setConfirmStop(true);
                }}
              >
                {confirmStop ? t("shareStopConfirm") : t("shareStop")}
              </button>
              <button
                type="button"
                className="btn primary"
                onClick={async () => {
                  const message = shareMessage(share, title, language);
                  showToast((await copyText(message)) ? t("shareCopied") : message);
                }}
              >
                <Copy size={14} />
                {t("shareCopy")}
              </button>
            </>
          ) : (
            <>
              {share && status === "gone" && (
                <button type="button" className="btn ghost" onClick={() => void forgetShare()}>
                  {t("shareStop")}
                </button>
              )}
              <button type="button" className="btn primary" disabled={busy} onClick={() => void create()}>
                {progress ? t("shareUploading", { n: progress.done, total: progress.total }) : t("shareCreate")}
              </button>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}
