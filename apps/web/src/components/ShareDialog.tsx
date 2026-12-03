import { useEffect, useMemo, useState } from "react";
import { Copy, Globe, Laptop, Link2, Lock, RefreshCw, Server, Unlock, Users, X } from "lucide-react";
import { cx } from "@shibamark/ui";
import { ApiError, type AccessEntry, shareLink } from "../api";
import { type LocalShareStatus, isDesktop, startLocalSharing, tunnelErrorKey, watchLocalShare } from "../desktop";
import {
  PREF_DESIGNER_NAME,
  PREF_SHARE_REQUIRE_PIN,
  changeShareExpiry,
  createShareForCurrent,
  defaultServer,
  fetchAccessLog,
  forgetShare,
  normalizeServer,
  rotateSharePin,
  setShareRequirePin,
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
const PREF_SHARE_MODE = "pointking2.shareMode";

type Mode = "local" | "server";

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

function isTunnelCode(code: string): boolean {
  return code.startsWith("tunnel_") || code.startsWith("local_share");
}

export function ShareDialog() {
  const t = useT();
  const share = useApp((state) => state.currentShare);
  const status = useApp((state) => state.shareStatus);
  const title = useApp((state) => state.currentName);
  const language = useApp((state) => state.language);
  const desktop = isDesktop();
  const [mode, setMode] = useState<Mode>(() => (desktop && preferences.get(PREF_SHARE_MODE) !== "server" ? "local" : "server"));
  const [server, setServer] = useState(defaultServer);
  const [inviter, setInviter] = useState(() => preferences.get(PREF_DESIGNER_NAME) ?? "");
  const [expiry, setExpiry] = useState<number | null>(7);
  const [requirePin, setRequirePin] = useState(() => preferences.get(PREF_SHARE_REQUIRE_PIN) !== "false");
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmStop, setConfirmStop] = useState(false);
  const [busy, setBusy] = useState(false);
  const [access, setAccess] = useState<AccessEntry[] | null>(null);
  const [tunnel, setTunnel] = useState<LocalShareStatus | null>(null);

  const close = () => useApp.setState({ shareOpen: false });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => (desktop ? watchLocalShare(setTunnel, 500) : undefined), [desktop]);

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

  const describe = (cause: unknown): string => {
    if (cause instanceof ApiError) return t("shareFailed", { message: cause.code === "network" ? t("shareSyncOffline") : cause.code });
    const message = String((cause as Error)?.message ?? cause);
    return isTunnelCode(message) ? t(tunnelErrorKey(message)) : t("shareFailed", { message });
  };

  const run = async (task: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (cause) {
      setError(describe(cause));
    } finally {
      setBusy(false);
    }
  };

  const create = () =>
    run(async () => {
      let base: string | null = null;
      if (mode === "server") {
        try {
          base = normalizeServer(server);
        } catch {
          base = "";
        }
        if (!base) {
          setError(t("shareServerMissing"));
          return;
        }
      }
      if (desktop) preferences.set(PREF_SHARE_MODE, mode);
      preferences.set(PREF_SHARE_REQUIRE_PIN, String(requirePin));
      await createShareForCurrent(base, expiry, inviter.trim(), (done, total) => setProgress({ done, total }), requirePin);
    }).finally(() => setProgress(null));

  const link = share ? shareLink(share.server, share.id) : "";
  const downloadMb = tunnel?.downloadBytes ? Math.max(1, Math.round(tunnel.downloadBytes / 1_000_000)) : null;

  /** What the create button says while working. */
  const busyLabel = (): string | null => {
    if (progress) return t("shareUploading", { n: progress.done, total: progress.total });
    if (!busy || mode !== "local") return null;
    if (tunnel?.state === "downloading") return t("tunnelDownloading", { percent: Math.round((tunnel.progress ?? 0) * 100) });
    return t("tunnelConnecting");
  };

  const tunnelLabel = (): string => {
    switch (tunnel?.state) {
      case "online":
        return t("tunnelOnline");
      case "downloading":
        return t("tunnelDownloading", { percent: Math.round((tunnel.progress ?? 0) * 100) });
      case "error":
        return t(tunnelErrorKey(tunnel.error));
      case "reconnecting":
        return t("tunnelReconnecting");
      default:
        return t("tunnelConnecting");
    }
  };

  const localShared = !!share?.local;
  const tunnelHealthy = !localShared || tunnel?.state === "online";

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
            <div className={cx("share-status", (status === "offline" || !tunnelHealthy) && "is-offline", tunnel?.state === "error" && localShared && "is-error")}>
              <span className="dot" />
              <b>{t("shareActive")}</b>
              <span>
                {localShared
                  ? tunnelLabel()
                  : status === "offline"
                    ? t("shareSyncOffline")
                    : status === "syncing"
                      ? t("shareSyncing")
                      : t("shareSyncOk")}
              </span>
              {localShared && tunnel?.state === "error" ? (
                <button type="button" className="btn sm" onClick={() => void startLocalSharing().catch(() => {})}>
                  <RefreshCw size={13} />
                  {t("tunnelRetry")}
                </button>
              ) : (
                <small>{new URL(share.server).host}</small>
              )}
            </div>
            {localShared && <p className="share-note">{t("tunnelLocalNote")}</p>}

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
              {share.pin ? <Lock size={13} /> : <Unlock size={13} />}
              {t("shareAccessMode")}
            </label>
            <div className="chips">
              <button
                type="button"
                className={cx("chip", !!share.pin && "is-on")}
                disabled={busy}
                onClick={() => !share.pin && void run(() => setShareRequirePin(true))}
              >
                {t("shareRequirePin")}
              </button>
              <button
                type="button"
                className={cx("chip", !share.pin && "is-on")}
                disabled={busy}
                onClick={() => !!share.pin && void run(() => setShareRequirePin(false))}
              >
                {t("shareNoPin")}
              </button>
            </div>

            {share.pin ? (
              <>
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
              </>
            ) : (
              <p className="share-note">{t("shareNoPinHint")}</p>
            )}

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

            {desktop && (
              <div className="share-modes" role="radiogroup" aria-label={t("shareTitle")}>
                {(["local", "server"] as const).map((option) => (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={mode === option}
                    className={cx("share-mode", mode === option && "is-on")}
                    disabled={busy}
                    onClick={() => {
                      setMode(option);
                      setError(null);
                    }}
                  >
                    {option === "local" ? <Laptop size={16} /> : <Server size={16} />}
                    <b>{option === "local" ? t("shareModeLocal") : t("shareModeServer")}</b>
                  </button>
                ))}
              </div>
            )}

            {mode === "local" ? (
              <>
                <p className="share-note">{t("shareModeLocalHint")}</p>
                {!tunnel?.installed && downloadMb && <p className="share-note">{t("shareFirstDownload", { size: downloadMb })}</p>}
              </>
            ) : (
              <>
                {desktop && <p className="share-note">{t("shareModeServerHint")}</p>}
                <label className="share-label" htmlFor="share-server">
                  <Globe size={13} />
                  {t("shareServer")}
                </label>
                <input
                  id="share-server"
                  className="share-input"
                  value={server}
                  placeholder="https://share.example.com/"
                  onChange={(event) => setServer(event.target.value)}
                />
                <small className="share-hint">{t("shareServerHint")}</small>
              </>
            )}

            <label className="share-label" htmlFor="share-inviter">
              {t("shareInviter")}
            </label>
            <input
              id="share-inviter"
              className="share-input"
              value={inviter}
              maxLength={40}
              placeholder={language === "zh" ? "王设计" : "Alex"}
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
            <label className="share-label">
              {requirePin ? <Lock size={13} /> : <Unlock size={13} />}
              {t("shareAccessMode")}
            </label>
            <div className="chips">
              <button type="button" className={cx("chip", requirePin && "is-on")} disabled={busy} onClick={() => setRequirePin(true)}>
                {t("shareRequirePin")}
              </button>
              <button type="button" className={cx("chip", !requirePin && "is-on")} disabled={busy} onClick={() => setRequirePin(false)}>
                {t("shareNoPin")}
              </button>
            </div>
            {!requirePin && <p className="share-note">{t("shareNoPinHint")}</p>}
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
                {share.pin ? t("shareCopy") : t("shareCopyNoPin")}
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
                {busyLabel() ?? (requirePin ? t("shareCreate") : t("shareCreateNoPin"))}
              </button>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}
