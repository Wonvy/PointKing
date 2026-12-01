/**
 * Desktop app updates: check a few seconds after launch (and from Help), show
 * the release notes, and install only when the user says so.
 */
import { appVersion, checkUpdate, isDesktop } from "./desktop";
import { preferences, showToast, t, useApp } from "./store";

const PREF_SKIPPED = "pointking2.skippedVersion";
const FIRST_CHECK_MS = 4000;

export function initUpdates(): void {
  if (!isDesktop()) return;
  void appVersion()
    .then((version) => version && useApp.setState({ appVersion: version }))
    .catch(() => {});
  window.setTimeout(() => void checkForUpdates(false), FIRST_CHECK_MS);
}

/** `manual`: the user asked, so always answer (up to date, failed, or the dialog). */
export async function checkForUpdates(manual: boolean): Promise<void> {
  if (!isDesktop()) return;
  if (manual) showToast(t("updateChecking"));
  try {
    const update = await checkUpdate();
    useApp.setState({ update });
    if (!update) {
      if (manual) showToast(t("updateLatest", { version: `v${useApp.getState().appVersion}` }));
      return;
    }
    if (manual || preferences.get(PREF_SKIPPED) !== update.version) useApp.setState({ updateOpen: true });
  } catch {
    if (manual) showToast(t("updateCheckFailed"));
  }
}

/** Don't ask about this version again (Help → Check for updates still shows it). */
export function skipUpdate(version: string): void {
  preferences.set(PREF_SKIPPED, version);
  useApp.setState({ updateOpen: false });
}

/**
 * When the notes have a "## 中文" and a "## English" section, only the one
 * matching the interface language is shown.
 */
export function notesFor(notes: string, language: "zh" | "en"): string {
  const sections = notes.split(/^#{1,3}\s*(中文|English)\s*$/im);
  if (sections.length < 3) return notes.trim();
  for (let index = 1; index < sections.length; index += 2) {
    if ((sections[index] === "中文") === (language === "zh")) return (sections[index + 1] ?? "").trim();
  }
  return notes.trim();
}
