import { ArrowUpCircle, CircleHelp, Cloud, CloudOff, Moon, Share2, Sun } from "lucide-react";
import { cx } from "@shibamark/ui";
import { PREF_LANGUAGE, PREF_THEME, preferences, useApp, useT } from "../store";
import { HelpMenu } from "./HelpMenu";

export function Header() {
  const t = useT();
  const name = useApp((state) => state.currentName);
  const pageCount = useApp((state) => state.loaded?.pages.length ?? 0);
  const theme = useApp((state) => state.theme);
  const language = useApp((state) => state.language);
  const helpOpen = useApp((state) => state.helpOpen);
  const mode = useApp((state) => state.mode);
  const client = useApp((state) => state.client);
  const hasDocument = useApp((state) => state.loaded !== null);
  const shared = useApp((state) => state.currentShare !== null);
  const shareStatus = useApp((state) => state.shareStatus);
  const version = useApp((state) => state.appVersion);
  const update = useApp((state) => state.update);

  const isDark =
    theme === "dark" || (theme === "system" && globalThis.matchMedia?.("(prefers-color-scheme: dark)").matches);

  return (
    <header className="header">
      <div className="wordmark">
        <img src="./favicon.svg" alt="" />
        <b>ShibaMark</b>
        {version && (
          <span className="app-version" title={t("version", { version })}>
            v{version}
          </span>
        )}
        {update && (
          <button type="button" className="update-pill" onClick={() => useApp.setState({ updateOpen: true })}>
            <ArrowUpCircle size={13} />
            {t("updatePill", { version: `v${update.version}` })}
          </button>
        )}
      </div>
      <nav className="crumbs" aria-label="breadcrumb">
        {mode === "client" ? (
          client?.inviter && <span>{t("fromInviter", { inviter: client.inviter })}</span>
        ) : (
          <span>{t("files")}</span>
        )}
        {(mode === "designer" || client?.inviter) && <span aria-hidden="true">/</span>}
        <b title={name}>{name || "—"}</b>
        {pageCount > 0 && <em>{t("pages", { n: pageCount })}</em>}
      </nav>
      {shareStatus !== "idle" && (
        <span className={cx("sync-pill", `is-${shareStatus}`)} title={shareStatus === "offline" ? t("shareSyncOffline") : undefined}>
          {shareStatus === "offline" || shareStatus === "gone" ? <CloudOff size={13} /> : <Cloud size={13} />}
          {shareStatus === "offline" || shareStatus === "gone"
            ? t("shareSyncOffline")
            : shareStatus === "syncing"
              ? t("shareSyncing")
              : t("shareSyncOk")}
        </span>
      )}
      <div className="header-actions">
        <div className="help-wrap">
          <button
            type="button"
            className={cx("btn ghost help-btn", helpOpen && "is-on")}
            data-tour="help"
            aria-expanded={helpOpen}
            onClick={() => useApp.setState({ helpOpen: !helpOpen })}
          >
            <CircleHelp size={16} />
            {t("help")}
          </button>
          {helpOpen && <HelpMenu />}
        </div>
        {mode === "designer" && hasDocument && (
          <button type="button" className={cx("btn", shared ? "" : "primary", "share-btn")} onClick={() => useApp.setState({ shareOpen: true })}>
            <Share2 size={15} />
            {shared ? t("shareActive") : t("share")}
          </button>
        )}
        <button
          type="button"
          className="icon-btn"
          title={t("toggleTheme")}
          aria-label={t("toggleTheme")}
          onClick={() => {
            const next = isDark ? "light" : "dark";
            preferences.set(PREF_THEME, next);
            useApp.setState({ theme: next });
          }}
        >
          {isDark ? <Sun size={16} /> : <Moon size={16} />}
        </button>
        <button
          type="button"
          className="btn ghost lang"
          onClick={() => {
            const next = language === "zh" ? "en" : "zh";
            preferences.set(PREF_LANGUAGE, next);
            useApp.setState({ language: next });
          }}
        >
          {t("switchLanguage")}
        </button>
      </div>
    </header>
  );
}
