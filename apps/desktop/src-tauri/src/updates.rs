//! Update checks for the desktop app. The web app asks `update_check`, shows
//! the release notes, and only calls `update_install` once the user agrees.
//! Updates are signed (minisign) and checked against the public key in
//! tauri.conf.json before anything is installed.

use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Runtime, State};
use tauri_plugin_updater::{Update, UpdaterExt};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub version: String,
    pub current_version: String,
    /// Release notes (Markdown), from the release's update manifest.
    pub notes: Option<String>,
    /// Release time, milliseconds since the Unix epoch.
    pub date: Option<i64>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    /// idle | downloading | installing | error
    pub state: String,
    pub downloaded: u64,
    pub total: Option<u64>,
    pub error: Option<String>,
}

#[derive(Default)]
pub struct Updates {
    pending: Mutex<Option<Update>>,
    progress: Mutex<Progress>,
}

impl Updates {
    fn set_progress(&self, change: impl FnOnce(&mut Progress)) {
        if let Ok(mut progress) = self.progress.lock() {
            change(&mut progress);
        }
    }
}

#[tauri::command]
pub fn app_version<R: Runtime>(app: AppHandle<R>) -> String {
    app.package_info().version.to_string()
}

/// Looks for a newer release. Ok(None) when up to date.
#[tauri::command]
pub async fn update_check<R: Runtime>(app: AppHandle<R>, updates: State<'_, Updates>) -> Result<Option<UpdateInfo>, String> {
    let updater = app.updater().map_err(|error| format!("update_unavailable: {error}"))?;
    let found = updater.check().await.map_err(|error| format!("update_check_failed: {error}"))?;
    let info = found.as_ref().map(|update| UpdateInfo {
        version: update.version.clone(),
        current_version: update.current_version.clone(),
        notes: update.body.clone().filter(|notes| !notes.trim().is_empty()),
        date: update.date.map(|date| date.unix_timestamp() * 1000),
    });
    if let Ok(mut pending) = updates.pending.lock() {
        *pending = found;
    }
    Ok(info)
}

/// Downloads, verifies and installs the update found by `update_check`, then
/// restarts PointKing. (On Windows the installer closes and reopens the app.)
#[tauri::command]
pub async fn update_install<R: Runtime>(app: AppHandle<R>, updates: State<'_, Updates>) -> Result<(), String> {
    let update = updates.pending.lock().ok().and_then(|mut pending| pending.take()).ok_or_else(|| "update_missing".to_owned())?;
    updates.set_progress(|progress| *progress = Progress { state: "downloading".into(), ..Progress::default() });
    let result = update
        .download_and_install(
            |chunk, total| {
                updates.set_progress(|progress| {
                    progress.downloaded += chunk as u64;
                    progress.total = total;
                })
            },
            || updates.set_progress(|progress| progress.state = "installing".into()),
        )
        .await;
    if let Err(error) = result {
        let message = format!("update_install_failed: {error}");
        updates.set_progress(|progress| {
            progress.state = "error".into();
            progress.error = Some(message.clone());
        });
        return Err(message);
    }
    app.restart();
}

#[tauri::command]
pub fn update_progress(updates: State<'_, Updates>) -> Progress {
    updates.progress.lock().map(|progress| progress.clone()).unwrap_or_default()
}
